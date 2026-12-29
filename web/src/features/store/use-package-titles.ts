import { useRuntime } from "../../shared/api.js";
import { readableName } from "./package-format.js";

/** The registry only knows package names. An installed one also has a name for people. */
export function usePackageTitles(): (packageName: string) => string {
  const components = useRuntime().data?.components ?? [];
  const titles = new Map(components.map(({ packageName, title }) => [packageName, title]));

  return (packageName) => titles.get(packageName) ?? readableName(packageName);
}
