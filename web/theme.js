// Runs before the first paint, so the chosen theme and television never flash in late.
let kept;
try {
  kept = JSON.parse(localStorage.getItem("silentfiles"));
} catch {
  // Unreadable settings count as none.
}
document.documentElement.dataset.theme = kept?.theme ?? "afterhours";
document.documentElement.dataset.model = kept?.model ?? "classic";
