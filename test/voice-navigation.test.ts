import assert from "node:assert/strict";
import test from "node:test";

import { parseHash, standaloneHref } from "../web/src/app/routes.js";
import type { RuntimeComponentDto } from "../web/src/shared/types.js";
import { commandFor, searchTargets, targetNotice, targetsFor } from "../web/src/features/voice/voice-navigation.js";

const home: RuntimeComponentDto = {
  instanceId: "action:villetta/ovest", kind: "action", id: "home-assistant.jev", packageId: "action-home-assistant",
  packageName: "@plaios/action-home-assistant", version: "1", enabled: true, config: { token: "secret" }, hasDataBridge: true,
  web: { moduleUrl: "/modules/ha", exportName: "default" },
};
const studio = { ...home, instanceId: "action:editing 2", id: "creator-studio.action", packageId: "creator-studio", packageName: "@plaios/creator-studio" };
const apps = targetsFor([home, studio]);
const gallery = apps.find(item => item.kind === "cameras")!;

test("Voce links to installed instances through the same Main route, without carrying bridge data", () => {
  assert.deepEqual(parseHash("#voce"), { view: "voce" });
  assert.doesNotMatch(JSON.stringify(apps), /secret|modules/);
  for (const [message, id] of [
    ["Apri Creator Studio!", studio.instanceId], ["Ehi PLAIOS, apri CreatorStudio per favore", studio.instanceId],
    ["Apri Home Assistant", home.instanceId], ["Fammi vedere le telecamere", home.instanceId],
    ["msotra le telecamere", home.instanceId], ["Mostrami tutte le telecamere", home.instanceId],
  ]) {
    const action = commandFor(message, apps);
    assert.equal(action.type, "open", message);
    assert.equal(action.choices.length, 1);
    assert.equal(action.filter, "");
    assert.deepEqual(parseHash(standaloneHref(action.choices[0].instanceId)), { view: "plugin", selectedId: id });
  }
});

test("camera navigation respects the current instance, its available locations and grid commands", () => {
  for (const id of ["home-assistant.action", "home-assistant.jev"]) {
    const local = targetsFor([{ ...home, id, web: undefined }]);
    const one = commandFor("Mostra la telecamera dell’ingresso a tutto schermo", local);
    assert.equal(one.type, "open");
    assert.equal(one.filter, "ingresso");
    assert.equal(one.expanded, true);
    assert.equal(one.choices[0].kind, "cameras");
  }
  const sources = [{ name: "Porta", area: "Caffè", entityId: "camera.porta" }];
  const action = commandFor("Mostra il caffè", apps, gallery, sources);
  assert.equal(action.type, "open");
  assert.equal(action.filter, "caffe");
  assert.equal(commandFor("Mostra la spesa", apps, gallery, sources).type, "chat");
  const grid = commandFor("Torna alla griglia", apps, gallery);
  assert.equal(grid.type, "open");
  assert.equal(grid.filter, "");
  assert.equal(commandFor("Chiudi le telecamere", apps, gallery).type, "close");
  assert.deepEqual(commandFor("Ingrandisci", apps, gallery), { type: "resize", expanded: true });
  assert.deepEqual(commandFor("Riduci", apps, gallery), { type: "resize", expanded: false });
});

test("unavailable plugins go to Store or Build and ambiguous commands require a choice", () => {
  const unrelated = { ...home, packageName: "@other/home-assistant" };
  assert.equal(targetsFor([unrelated]).some(item => item.kind === "cameras"), false);
  for (const message of ["Mostra le telecamere", "Apri Creator Studio"]) {
    const command = commandFor(message, []);
    assert.equal(command.type, "notice");
    assert.match(command.notice.href, /^#store\//);
  }
  for (const change of [{ enabled: false }, { runtimeError: "secret" }, { hasDataBridge: false }]) {
    const notice = targetNotice(gallery, { ...home, ...change });
    assert.equal(notice?.href, "#component/action%3Avilletta%2Fovest");
    assert.doesNotMatch(JSON.stringify(notice), /secret/);
  }
  const other = { ...home, instanceId: "action:secondo" };
  const choices = targetsFor([home, other]);
  const result = commandFor("Mostra le telecamere", choices);
  assert.equal(result.type, "open");
  assert.equal(result.choices.length, 2);
  const known = commandFor("Mostra la telecamera del garage", choices, gallery);
  assert.equal(known.type, "open");
  assert.deepEqual(known.choices, [gallery]);
  const ready = commandFor("Apri home assistant", targetsFor([{ ...home, enabled: false }, other]));
  assert.equal(ready.type, "open");
  assert.deepEqual(ready.choices.map(item => item.instanceId), [other.instanceId]);
});

test("the catalog understands the localized Main label and the original plugin name", () => {
  const component = { ...studio, packageId: "action-lists", packageName: "@plaios/action-lists", id: "lists.action", instanceId: "action:lists" };
  const entry = { instanceId: component.instanceId, summary: { title: "Liste personali", icon: "list-checks" } };
  const items = targetsFor([component, home, studio], [entry]);
  for (const prompt of ["Apri le liste personali", "Mostra Lists"]) {
    const result = commandFor(prompt, items);
    assert.equal(result.type, "open");
    assert.equal(result.choices[0].title, "Liste personali");
  }
  assert.deepEqual(searchTargets(items, "PERsònali List").map(item => item.instanceId), ["action:lists"]);
  assert.equal(searchTargets(items, "inesistente").length, 0);
});

test("only navigation bypasses the agent, and URLs cannot be opened in an iframe", () => {
  for (const text of ["Non aprire Creator Studio", "Spegni le telecamere", "Com’è il progetto in Creator Studio?",
    "Accendi la luce dello studio", "Mostra la lista della spesa"]) {
    assert.equal(commandFor(text, apps).type, "chat");
  }
  for (const url of ["https://example.test", "javascript:alert(1)", "data:text/html,test", "<iframe>"]) {
    assert.equal(commandFor("Apri " + url, apps).type, "notice");
  }
  assert.equal(commandFor("Mostra i plugin", apps).type, "catalog");
});
