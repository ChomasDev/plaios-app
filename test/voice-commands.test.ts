import assert from "node:assert/strict";
import test from "node:test";

import { camerasHref, mainHref, parseHash, standaloneHref } from "../web/src/app/routes.js";
import { appsFor } from "../web/src/features/apps/apps-model.js";
import { commandFor, targetsFor } from "../web/src/features/voice/commands.js";
import type { RuntimeComponentDto } from "../web/src/shared/types.js";

const home: RuntimeComponentDto = {
  instanceId: "action:villetta/ovest", kind: "action", id: "home-assistant.jev", packageId: "action-home-assistant",
  packageName: "@plaios/action-home-assistant", title: "Home Assistant", version: "1", enabled: true, config: { token: "secret" }, hasDataBridge: true,
  web: { moduleUrl: "/modules/ha", exportName: "default" },
};
const studio = { ...home, instanceId: "action:editing 2", id: "creator-studio.action", packageId: "creator-studio", packageName: "@plaios/creator-studio", title: "Creator Studio" };
const lists = { ...home, instanceId: "action:lists", id: "lists.action", packageId: "action-lists", packageName: "@plaios/action-lists", title: "Liste personali" };
const targetsOf = (...components: RuntimeComponentDto[]) => targetsFor(appsFor(components, [], []));
const targets = targetsOf(home, studio, lists);
const cameras = targets.find(({ kind }) => kind === "cameras")!;

test("a request to open an app finds it by the name on the page or by its original one", () => {
  for (const [sentence, id] of [
    ["Apri Creator Studio!", studio.instanceId],
    ["Ehi PLAIOS, apri CreatorStudio per favore", studio.instanceId],
    ["Apri le liste personali", lists.instanceId],
    ["Mostra Lists", lists.instanceId],
    ["Fammi vedere le telecamere", cameras.id],
  ] as const) {
    const command = commandFor(sentence, targets);
    assert.equal(command.type, "open", sentence);
    assert.deepEqual(command.choices.map((target) => target.id), [id]);
  }
});

test("cameras can be asked by place, and open on a page of their own", () => {
  const command = commandFor("Mostra la telecamera dell’ingresso a tutto schermo", targets);
  assert.equal(command.type, "open");
  assert.equal(command.about, "ingresso");
  assert.equal(command.expanded, true);
  assert.deepEqual(parseHash(camerasHref(home.instanceId, "porta/retro")), { view: "cameras", selectedId: home.instanceId, query: "porta/retro" });
  assert.equal(targetsOf({ ...home, packageName: "@other/home-assistant" }).some(({ kind }) => kind === "cameras"), false);
});

test("the front window closes and changes size by voice", () => {
  assert.equal(commandFor("Chiudi le telecamere", targets, cameras).type, "close");
  assert.equal(commandFor("Chiudi la finestra", targets).type, "close");
  assert.deepEqual(commandFor("Ingrandisci", targets, cameras), { type: "resize", expanded: true });
  assert.deepEqual(commandFor("Riduci", targets, cameras), { type: "resize", expanded: false });
  assert.equal(commandFor("Ingrandisci", targets).type, "ask");
});

test("two apps with one name ask which, unless only one of them works", () => {
  const second = { ...home, instanceId: "action:secondo", id: "home-assistant.action" };
  const both = commandFor("Mostra le telecamere", targetsOf(home, second));
  assert.equal(both.type, "open");
  assert.equal(both.choices.length, 2);
  assert.notEqual(both.choices[0]!.title, both.choices[1]!.title);

  const one = commandFor("Apri home assistant", targetsOf({ ...home, enabled: false }, second));
  assert.equal(one.type, "open");
  assert.deepEqual(one.choices.map(({ id }) => id), [second.instanceId]);
});

test("everything else goes to the agent", () => {
  for (const sentence of [
    "Non aprire Creator Studio", "Spegni le telecamere", "Com’è il progetto in Creator Studio?", "Accendi la luce dello studio",
    "Mostra la lista della spesa", "Apri https://example.test", "Apri il cancello",
  ]) {
    assert.equal(commandFor(sentence, targets).type, "ask", sentence);
  }
});

test("a query for the page of an app does not become part of its id", () => {
  assert.equal(mainHref(home.instanceId, "edit=1"), `${mainHref(home.instanceId)}?edit=1`);
  assert.deepEqual(parseHash(mainHref(home.instanceId, "edit=1")), { view: "main", selectedId: home.instanceId });
  assert.deepEqual(parseHash(standaloneHref(home.instanceId, "edit=1")), { view: "plugin", selectedId: home.instanceId });
});
