const sharedPackages = new Set([
  "@plaios/core",
  "@plaios/microfrontend",
  "@plaios/systems",
  "@plaios/remote-client",
  "@plaios/voice-profile",
]);

/** Applied by the loader and the workspace linter, even before a package is installed. */
export function reservedDependency(name: string): boolean {
  const id = name.toLowerCase();

  if (sharedPackages.has(id)) return false;

  return id === "plaios" || id === "agent-os-runtime" ||
    id.startsWith("@plaios/") || id.startsWith("@agent-os/");
}
