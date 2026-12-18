/** Open the Ads Assistant in a new chat with a question already typed (the person still presses Send). */
export function askAssistant(text: string, navigate: (to: string) => void) {
  try { sessionStorage.setItem("drx-ask", text); } catch { /* private mode */ }
  navigate("/chat");
}
export function takeAsk(): string | null {
  try { const v = sessionStorage.getItem("drx-ask"); if (v) sessionStorage.removeItem("drx-ask"); return v; } catch { return null; }
}
