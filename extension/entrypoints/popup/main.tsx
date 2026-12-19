import "@/assets/app.css";
import { createRoot } from "react-dom/client";
import { App } from "@/components/app/app";
import { applyBootTheme } from "@/components/theme";

applyBootTheme();
createRoot(document.getElementById("root")!).render(<App surface="popup" />);
