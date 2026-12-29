import { Select } from "@plaios/microfrontend";

import { usePackageDetail } from "../../shared/api.js";
import { formatAge } from "./package-format.js";

/** Every published version of a package, newest first. */
export function VersionSelect({ name, installed, latest, value, onChange, disabled }: {
  name: string;
  installed?: string;
  latest?: string;
  value: string;
  onChange(version: string): void;
  disabled?: boolean;
}) {
  const detail = usePackageDetail(name);

  // Until the registry answers, the two known versions keep the select usable.
  const known = [...new Set([latest, installed].filter((item) => item !== undefined))].map((version) => ({ version, date: undefined }));
  const versions = detail.data?.versions ?? known;

  const describe = (version: string, date?: string) => {
    const note = version === installed ? "installata" : version === latest ? "la più recente" : formatAge(date);

    return note ? `${version}, ${note}` : version;
  };

  return <Select value={value} disabled={disabled} aria-label={`Versione di ${name}`} onChange={(event) => onChange(event.target.value)} className="max-w-64">
    {versions.map(({ version, date }) => <option key={version} value={version}>{describe(version, date)}</option>)}
  </Select>;
}
