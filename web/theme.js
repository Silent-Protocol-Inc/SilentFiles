// Runs before the first paint, so the chosen theme never flashes in late.
try {
  document.documentElement.dataset.theme = JSON.parse(localStorage.getItem("silentfiles") ?? "{}").theme ?? "afterhours";
} catch {
  document.documentElement.dataset.theme = "afterhours";
}
