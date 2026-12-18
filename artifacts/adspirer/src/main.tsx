import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

// After a deploy, an open tab may ask for a page file that no longer exists: reload once to get the new build.
window.addEventListener("vite:preloadError", (e) => {
  const k = "drx_reload_once";
  if (sessionStorage.getItem(k)) return;
  sessionStorage.setItem(k, "1");
  e.preventDefault();
  window.location.reload();
});
window.addEventListener("load", () => setTimeout(() => sessionStorage.removeItem("drx_reload_once"), 10000));

createRoot(document.getElementById("root")!).render(<App />);
