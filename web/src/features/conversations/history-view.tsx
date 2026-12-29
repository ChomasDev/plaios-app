import { Button, Empty } from "@plaios/microfrontend";
import { useEffect, useState } from "react";

import { navigate } from "../../app/routes.js";
import { Page } from "../../shared/ui/page.js";
import { SearchField } from "../../shared/ui/search-field.js";
import { ConversationRow } from "./conversation-row.js";
import type { Conversations } from "./use-conversations.js";

/** Every conversation held here, from any browser, written or spoken. */
export function HistoryView({ conversations }: { conversations: Conversations }) {
  const [search, setSearch] = useState("");
  const { conversations: all, refresh } = conversations;
  // A call that just ended on this page is not in the list yet.
  useEffect(() => { void refresh().catch(() => undefined); }, [refresh]);
  const needle = search.trim().toLocaleLowerCase("it");
  const visible = all.filter(({ title }) => title.toLocaleLowerCase("it").includes(needle));

  const pick = (id: string) => { conversations.select(id); navigate("chat"); };
  const startNew = () => { conversations.startNew(); navigate("chat"); };

  return <Page title="Cronologia" aside={<Button variant="outline" onClick={startNew}>Nuova conversazione</Button>}>
    {all.length ? <div className="mb-4 flex"><SearchField label="Cerca una conversazione" value={search} onChange={setSearch} /></div>
      : <Empty title="Nessuna conversazione">Quello che chiedi resta qui, da qualunque dispositivo.</Empty>}
    {all.length && !visible.length ? <p className="text-muted-foreground">Nessuna conversazione con queste parole.</p> : null}
    <ul>{visible.map((item) => <ConversationRow
      key={item.id}
      conversation={item}
      current={item.id === conversations.currentId}
      onPick={() => pick(item.id)}
    />)}</ul>
  </Page>;
}
