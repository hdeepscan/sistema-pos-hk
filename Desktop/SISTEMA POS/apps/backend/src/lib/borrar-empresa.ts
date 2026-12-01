import { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";

// Borra un negocio con TODOS sus datos.
//
// La mayoría de tablas se borran solas en cascada al borrar la empresa, pero algunas relaciones
// impiden borrar un usuario, sucursal, producto, cliente o proveedor mientras haya ventas, compras,
// gastos, abonos, movimientos, etc. que lo usen (por eso antes salía "Error eliminando empresa").
// Aquí se leen esas relaciones de la propia base de datos y se borran primero los registros que
// apuntan a datos de este negocio; así sigue funcionando aunque se agreguen tablas nuevas.

const ident = (t: string) => (t.startsWith('"') ? t : `"${t.replace(/"/g, '""')}"`);

export async function borrarEmpresaCompleta(empresaId: string): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      const tablasConEmpresa = new Set(
        (
          await tx.$queryRaw<{ tabla: string }[]>`
            SELECT table_name AS tabla FROM information_schema.columns
            WHERE table_schema = current_schema() AND column_name = 'empresaId'`
        ).map((r) => r.tabla)
      );
      // Relaciones que NO se borran en cascada (RESTRICT / NO ACTION).
      const relaciones = await tx.$queryRaw<{ tabla: string; columna: string; padre: string }[]>`
        SELECT hijo.relname AS tabla, a.attname AS columna, padre.relname AS padre
        FROM pg_constraint c
        JOIN pg_class hijo ON hijo.oid = c.conrelid
        JOIN pg_class padre ON padre.oid = c.confrelid
        JOIN pg_namespace n ON n.oid = hijo.relnamespace AND n.nspname = current_schema()
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        WHERE c.contype = 'f' AND c.confdeltype IN ('r', 'a') AND array_length(c.conkey, 1) = 1`;

      let pendientes = relaciones.filter((r) => tablasConEmpresa.has(r.padre));
      // Se repite porque borrar unas filas puede destrabar otras (p. ej. abonos antes que ventas).
      for (let vuelta = 0; vuelta < 10 && pendientes.length; vuelta++) {
        const siguen: typeof pendientes = [];
        for (const r of pendientes) {
          await tx.$executeRawUnsafe("SAVEPOINT borrar_rel");
          try {
            await tx.$executeRawUnsafe(
              `DELETE FROM ${ident(r.tabla)} WHERE ${ident(r.columna)} IN (SELECT "id" FROM ${ident(r.padre)} WHERE "empresaId" = $1)`,
              empresaId
            );
            await tx.$executeRawUnsafe("RELEASE SAVEPOINT borrar_rel");
          } catch {
            await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT borrar_rel");
            siguen.push(r);
          }
        }
        if (siguen.length === pendientes.length) break;
        pendientes = siguen;
      }

      await tx.adminAuditoria.deleteMany({ where: { entidad_id: empresaId } });
      await tx.empresa.delete({ where: { id: empresaId } });
    },
    { timeout: 120_000, maxWait: 10_000 }
  );
}

/** Mensaje entendible cuando la base de datos no deja borrar. */
export function motivoErrorBorrado(error: unknown): string {
  if (error instanceof Prisma.PrismaClientKnownRequestError || error instanceof Prisma.PrismaClientUnknownRequestError) {
    const tabla = /on table "([^"]+)"/.exec(error.message)?.[1];
    return `No se pudo eliminar: todavía hay registros relacionados${tabla ? ` en "${tabla}"` : ""}.`;
  }
  return error instanceof Error ? error.message.slice(0, 200) : "Error eliminando empresa";
}
