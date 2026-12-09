import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "./App";
import "./styles.css";
import "./styles/typography.css";
import "./styles/components.css";
import "./styles/mobile.css";
// Identidad de la web (www.centrala.com.co): va de último para unificar todo.
import "./styles/tema-web.css";
import "./styles/pulido.css";
import "./styles/contable.css";
import "./styles/asistente.css";
import "./styles/cursor-pro.css";
import { registrarPWA } from "./lib/pwa";
import { activarCursorPro } from "./lib/cursor-pro";
import { DialogoHost } from "./lib/dialogo";
import { cargarClarity } from "./lib/clarity";

registrarPWA();
cargarClarity();
activarCursorPro();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <HashRouter>
      <App />
      <DialogoHost />
    </HashRouter>
  </React.StrictMode>
);
