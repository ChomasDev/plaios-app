import assert from "node:assert/strict";
import test from "node:test";
import { ConfigurationEditor, type ComponentInstance } from "@plaios/microfrontend";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mergeConfig, publicConfig } from "../src/public-config.js";
import type { DynamicManifestInterface } from "../src/types.js";

const manifest: DynamicManifestInterface = {
  id: "fixture.input",
  kind: "input",
  name: "Fixture",
  entry: ".",
  export: ".",
  config: [
    { key: "chatId", type: "secret", default: "hidden-default", required: true },
    { key: "secretsKey", type: "string", default: "hidden-key", example: "hidden-example" },
    { key: "account", env: "ACCOUNT_API_KEY", default: "hidden-api-key" },
    { key: "retries", type: "number", default: 0 },
  ],
};

test("the public descriptor contains write-only fields, safe defaults and no saved credentials", () => {
  const configured = {
    chatId: "hidden-chat",
    secretsKey: "hidden-key",
    account: "hidden-account",
    botToken: "hidden-token",
    ACCESS_TOKEN_2: "hidden-token",
    DB_PASSWORD: "hidden-password",
    "api-key": "hidden-api-key",
    retries: 5,
    maxTokens: 200,
    enabled: false,
  };
  const previous = structuredClone({ configured, manifest });
  const descriptor = publicConfig(manifest, configured);

  assert.deepEqual(descriptor.config, { retries: 5, maxTokens: 200, enabled: false });
  assert.deepEqual(descriptor.configFields, [
    { key: "chatId", type: "secret", required: true },
    { key: "secretsKey", type: "secret" },
    { key: "account", env: "ACCOUNT_API_KEY", type: "secret" },
    { key: "retries", type: "number", default: 0 },
  ]);
  assert.doesNotMatch(JSON.stringify(descriptor), /hidden-/);
  assert.deepEqual(mergeConfig(manifest, configured, descriptor.config), configured);
  assert.deepEqual({ configured, manifest }, previous);
});

test("the editor keeps secret fields empty even with old values and JSON hints", () => {
  const component: ComponentInstance = {
    instanceId: "input:fixture",
    kind: manifest.kind,
    id: manifest.id,
    config: { chatId: "hidden-saved", retries: 5 },
    fields: [
      { key: "chatId", type: "secret", default: "hidden-default", description: "JSON credential" },
      { key: "retries", type: "number" },
    ],
  };
  const page = renderToStaticMarkup(createElement(ConfigurationEditor, { component }));

  assert.match(page, /type="password"[^>]+value=""/);
  assert.match(page, /type="number"[^>]+value="5"/);
  assert.match(page, /conservare le credenziali salvate/);
  assert.match(page, /<fieldset disabled/);
  assert.match(page, /Sola lettura/);
  assert.doesNotMatch(page, /hidden-|<textarea|>Show</);
});

test("a save replaces public fields, ignores blank secrets and accepts new credentials verbatim", () => {
  const current = {
    password: "previous",
    chatId: "123",
    token: "old",
    obsolete: true,
  };
  const incoming = {
    password: "  ",
    chatId: null,
    token: " replacement ",
    apiKey: "",
    secretsKey: "first",
    enabled: false,
  };

  assert.deepEqual(mergeConfig(manifest, current, incoming), {
    password: "previous",
    chatId: "123",
    token: " replacement ",
    secretsKey: "first",
    enabled: false,
  });
  assert.equal(current.token, "old");
  assert.equal(incoming.password, "  ");
});

test("nested credentials survive ordinary edits without preserving deleted public siblings", () => {
  const current = {
    options: {
      headers: { Authorization: "hidden-header", Accept: "json" },
      nested: { password: "hidden-password", label: "old", obsolete: true },
    },
  };
  const { config } = publicConfig(manifest, current);
  assert.deepEqual(config, {
    options: { headers: { Accept: "json" }, nested: { label: "old", obsolete: true } },
  });

  const incoming = {
    options: { headers: { Accept: "text" }, nested: { label: "new", password: "" } },
  };
  const saved = mergeConfig(manifest, current, incoming);

  assert.deepEqual(saved, {
    options: {
      headers: { Authorization: "hidden-header", Accept: "text" },
      nested: { label: "new", password: "hidden-password" },
    },
  });
  assert.notEqual(saved.options, incoming.options);
  assert.deepEqual(mergeConfig(manifest, current, config), current);
  assert.throws(() => mergeConfig(manifest, current, { options: "invalid" }), /remain an object/);
});

test("secret records and named header values remain write-only and can be replaced", () => {
  const component = {
    ...manifest,
    config: [{ key: "userIdMap", type: "secret" }],
  };
  const current = {
    userIdMap: { first: "hidden-user" },
    headers: [{ name: "Authorization", value: "hidden-auth" }],
    options: { connection: { type: "secret", value: "hidden-connection" } },
  };
  const { config } = publicConfig(component, current);

  assert.deepEqual(config, { options: {} });
  assert.deepEqual(mergeConfig(component, current, config), current);
  assert.deepEqual(mergeConfig(component, current, { ...config, userIdMap: "new:user" }), {
    ...current,
    userIdMap: "new:user",
  });
});

test("credentials in lists, JSON-encoded settings and nested defaults stay off the wire", () => {
  const devices = [{ id: "first", privateKey: "hidden-key" }];
  const current = {
    devices: JSON.stringify(devices),
    peers: [{ key: "-----BEGIN OPENSSH PRIVATE KEY-----\nhidden-fixture" }],
    accounts: [{ options: { access_token: "hidden-token" } }],
    tags: ["public"],
  };
  const component = {
    ...manifest,
    config: [
      { key: "devices", type: "string" },
      { key: "options", default: { headers: { apiKey: "hidden-key" } } },
    ],
  };
  const descriptor = publicConfig(component, current);

  assert.deepEqual(descriptor.config, { tags: ["public"] });
  assert.doesNotMatch(JSON.stringify(descriptor), /hidden-/);
  assert.deepEqual(mergeConfig(component, current, descriptor.config), current);
  assert.deepEqual(mergeConfig(component, current, { devices: "", tags: [] }), {
    ...current,
    tags: [],
  });
  assert.deepEqual(mergeConfig(component, current, { accounts: [], tags: [] }), {
    ...current,
    tags: [],
  });
});

test("environment values are private regardless of their names and are updated individually", () => {
  const environment: DynamicManifestInterface = {
    ...manifest,
    id: "env-node.map",
    kind: "env",
    config: undefined,
  };
  const current = { values: { COLOR: "hidden-color", REGION: "hidden-region" } };
  const descriptor = publicConfig(environment, current);

  assert.deepEqual(descriptor, { config: {} });
  assert.deepEqual(mergeConfig(environment, current, descriptor.config), current);
  assert.deepEqual(mergeConfig(environment, current, { values: { COLOR: "", CITY: "new" } }), {
    values: { ...current.values, CITY: "new" },
  });
  assert.deepEqual(publicConfig(environment, current.values).config, {});
  assert.deepEqual(mergeConfig(environment, current.values, {}), current.values);

  const dotenv = {
    ...environment,
    id: "custom.environment",
    config: [{ key: "filePath" }, { key: "required" }],
  };
  const configured = { ...current, filePath: "fixture.env", required: true, CUSTOM_VARIABLE: "private" };

  assert.deepEqual(publicConfig(dotenv, configured).config, {
    filePath: "fixture.env",
    required: true,
  });
});
