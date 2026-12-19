import "@/assets/app.css";
import { createRoot } from "react-dom/client";
import { OptionsApp } from "@/components/options/options-app";
import { applyBootTheme } from "@/components/theme";

applyBootTheme();
createRoot(document.getElementById("root")!).render(<OptionsApp />);
