"use strict";

// ─── Memory Schema Validator Tests (T-AML-001 P0) ─────────────────────────────
//
// Coverage: lib/memory/schema-validator.js — draft-07 子集校验器的关键字行为、
// 路径格式、错误消息格式，以及「错误不回显实例值」的隐私约束。

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  validate,
  validateMessages,
} = require("../../lib/memory/schema-validator");

test("schema-validator: 必填字段缺失被拒绝", () => {
  const schema = {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
    },
    required: ["id", "name"],
  };
  const ok = validate({ id: "a", name: "b" }, schema);
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.errors, []);

  const bad = validate({ id: "a" }, schema);
  assert.equal(bad.valid, false);
  assert.equal(bad.errors.length, 1);
  assert.equal(bad.errors[0].keyword, "required");
  assert.equal(bad.errors[0].path, "$.name");
  assert.equal(bad.errors[0].message, "缺少必填字段");
});

test("schema-validator: required 只在 type 为 object 时生效", () => {
  const schema = { type: "string", required: ["id"] };
  const result = validate("not-an-object", schema);
  assert.equal(result.valid, true);
});

test("schema-validator: additionalProperties false 拒绝多余键", () => {
  const schema = {
    type: "object",
    properties: { id: { type: "string" } },
    additionalProperties: false,
  };
  assert.equal(validate({ id: "a" }, schema).valid, true);

  const bad = validate({ id: "a", extra: 1 }, schema);
  assert.equal(bad.valid, false);
  assert.equal(bad.errors[0].keyword, "additionalProperties");
  assert.equal(bad.errors[0].path, "$.extra");
});

test("schema-validator: patternProperties 对匹配键应用子 schema", () => {
  const schema = {
    type: "object",
    patternProperties: {
      "^x-": { type: "number" },
    },
    additionalProperties: false,
  };
  assert.equal(validate({ "x-a": 1 }, schema).valid, true);

  const bad = validate({ "x-a": "not-a-number" }, schema);
  assert.equal(bad.valid, false);
  assert.equal(bad.errors[0].keyword, "type");
  assert.equal(bad.errors[0].path, "$.x-a");
});

test("schema-validator: enum 与 const 生效", () => {
  const enumSchema = { enum: ["episodic", "semantic"] };
  assert.equal(validate("episodic", enumSchema).valid, true);
  assert.equal(validate("procedural", enumSchema).valid, false);

  const constSchema = { const: 42 };
  assert.equal(validate(42, constSchema).valid, true);
  const bad = validate(43, constSchema);
  assert.equal(bad.valid, false);
  assert.equal(bad.errors[0].keyword, "const");
});

test("schema-validator: type 数组 [object, null] 同时接受对象与 null", () => {
  const schema = { type: ["object", "null"] };
  assert.equal(validate({ a: 1 }, schema).valid, true);
  assert.equal(validate(null, schema).valid, true);

  const bad = validate("str", schema);
  assert.equal(bad.valid, false);
  assert.equal(bad.errors[0].keyword, "type");
});

test("schema-validator: format date 拒绝非法日期、通过合法日期", () => {
  const schema = { type: "string", format: "date" };
  assert.equal(validate("2026-01-15", schema).valid, true);
  assert.equal(validate("2026-02-30", schema).valid, false);
  assert.equal(validate("2026-13-01", schema).valid, false);
  assert.equal(validate("2026-1-1", schema).valid, false);

  const bad = validate("2026-02-30", schema);
  assert.equal(bad.errors[0].keyword, "format");
  assert.equal(bad.errors[0].message, "不满足 format date");
});

test("schema-validator: format date-time 接受 Z 与 +08:00，拒绝缺时区", () => {
  const schema = { type: "string", format: "date-time" };
  assert.equal(validate("2026-01-15T08:30:00Z", schema).valid, true);
  assert.equal(validate("2026-01-15T08:30:00+08:00", schema).valid, true);
  assert.equal(validate("2026-01-15T08:30:00.123Z", schema).valid, true);
  assert.equal(validate("2026-01-15T08:30:00", schema).valid, false);
});

test("schema-validator: format email 生效，其他 format 忽略", () => {
  const schema = { type: "string", format: "email" };
  assert.equal(validate("user.name@example.com", schema).valid, true);
  assert.equal(validate("not-an-email", schema).valid, false);

  const ignored = validate("whatever", { type: "string", format: "uri" });
  assert.equal(ignored.valid, true);
});

test("schema-validator: $ref 指向 #/$defs/name 与 #/definitions/name", () => {
  const schema = {
    $defs: {
      name: { type: "string", minLength: 2 },
    },
    type: "object",
    properties: {
      title: { $ref: "#/$defs/name" },
    },
  };
  assert.equal(validate({ title: "abc" }, schema).valid, true);
  assert.equal(validate({ title: "a" }, schema).valid, false);

  const legacySchema = {
    definitions: {
      name: { type: "string" },
    },
    $ref: "#/definitions/name",
  };
  assert.equal(validate("ok", legacySchema).valid, true);
  assert.equal(validate(123, legacySchema).valid, false);
});

test("schema-validator: allOf 要求全部分支通过", () => {
  const schema = {
    allOf: [{ type: "object" }, { required: ["id"] }],
  };
  assert.equal(validate({ id: "a" }, schema).valid, true);
  const bad = validate({}, schema);
  assert.equal(bad.valid, false);
  assert.equal(bad.errors[0].keyword, "allOf");
});

test("schema-validator: anyOf 至少一个分支通过即可", () => {
  const schema = {
    anyOf: [{ type: "string" }, { type: "number" }],
  };
  assert.equal(validate("s", schema).valid, true);
  assert.equal(validate(1, schema).valid, true);
  const bad = validate(true, schema);
  assert.equal(bad.valid, false);
  assert.equal(bad.errors[0].keyword, "anyOf");
});

test("schema-validator: oneOf 命中零个或两个分支都报错", () => {
  const schema = {
    oneOf: [{ type: "string" }, { type: "number" }],
  };
  assert.equal(validate("s", schema).valid, true);
  assert.equal(validate(1, schema).valid, true);
  assert.equal(validate(true, schema).valid, false);

  const ambiguous = {
    oneOf: [{ type: "string" }, { minLength: 1 }],
  };
  const bad = validate("s", ambiguous);
  assert.equal(bad.valid, false);
  assert.equal(bad.errors[0].keyword, "oneOf");
});

test("schema-validator: not 子 schema 必须不通过", () => {
  const schema = { not: { type: "string" } };
  assert.equal(validate(1, schema).valid, true);
  const bad = validate("s", schema);
  assert.equal(bad.valid, false);
  assert.equal(bad.errors[0].keyword, "not");
});

test("schema-validator: if / then / else 条件分支生效", () => {
  const schema = {
    type: "object",
    properties: { kind: { type: "string" } },
    if: { properties: { kind: { const: "a" } }, required: ["kind"] },
    then: { required: ["value"] },
    else: { required: ["other"] },
  };
  assert.equal(validate({ kind: "a", value: 1 }, schema).valid, true);
  assert.equal(validate({ kind: "b", other: 1 }, schema).valid, true);
  assert.equal(validate({ kind: "a" }, schema).valid, false);
  assert.equal(validate({ kind: "b" }, schema).valid, false);
});

test("schema-validator: uniqueItems 拒绝重复元素", () => {
  const schema = { type: "array", uniqueItems: true };
  assert.equal(validate([1, 2, 3], schema).valid, true);
  assert.equal(validate([{ a: 1 }, { a: 2 }], schema).valid, true);
  const bad = validate([1, 1], schema);
  assert.equal(bad.valid, false);
  assert.equal(bad.errors[0].keyword, "uniqueItems");

  const dupObject = validate([{ a: 1 }, { a: 1 }], schema);
  assert.equal(dupObject.valid, false);
});

test("schema-validator: 数值与长度边界按包含/不包含语义判定", () => {
  assert.equal(validate(5, { minimum: 5 }).valid, true);
  assert.equal(validate(5, { maximum: 5 }).valid, true);
  assert.equal(validate(5, { exclusiveMinimum: 5 }).valid, false);
  assert.equal(validate(5, { exclusiveMaximum: 5 }).valid, false);
  assert.equal(validate(10, { multipleOf: 5 }).valid, true);
  assert.equal(validate(11, { multipleOf: 5 }).valid, false);
  assert.equal(validate("ab", { minLength: 2 }).valid, true);
  assert.equal(validate("ab", { maxLength: 2 }).valid, true);
  assert.equal(validate("abc", { maxLength: 2 }).valid, false);
});

test("schema-validator: 路径格式为 $ / $.foo / $.items[0]", () => {
  const schema = {
    type: "object",
    properties: {
      foo: { type: "number" },
      items: { type: "array", items: { type: "number" } },
    },
  };
  const result = validate({ foo: "x", items: [1, "y"] }, schema);
  assert.equal(result.valid, false);
  const paths = result.errors.map((e) => e.path).sort();
  assert.deepEqual(paths, ["$.foo", "$.items[1]"]);
});

test("schema-validator: 错误对象不含实例值（隐私约束）", () => {
  const secret = "secret-token-9f3a2b";
  const schema = {
    type: "object",
    properties: {
      token: { type: "number" },
    },
    required: ["apiKey"],
  };
  const result = validate({ token: secret }, schema);
  assert.equal(result.valid, false);
  const dumped = JSON.stringify(result.errors);
  assert.equal(dumped.includes(secret), false);
  for (const err of result.errors) {
    assert.deepEqual(Object.keys(err).sort(), ["keyword", "message", "path"]);
  }
});

test("schema-validator: validateMessages 返回字符串数组", () => {
  const schema = {
    type: "object",
    properties: { id: { type: "string" } },
    required: ["id"],
  };
  const messages = validateMessages({}, schema);
  assert.ok(Array.isArray(messages));
  assert.equal(messages.length, 1);
  assert.equal(typeof messages[0], "string");
  assert.equal(messages[0], "$.id: required 缺少必填字段");

  assert.deepEqual(validateMessages({ id: "a" }, schema), []);
});

test("schema-validator: 空 schema 全部通过，未知关键字忽略", () => {
  assert.equal(validate({ a: 1 }, {}).valid, true);
  const withUnknown = {
    type: "object",
    dependencies: { id: ["other"] },
    $comment: "ignored",
    examples: [{ id: 1 }],
  };
  assert.equal(validate({ id: 1 }, withUnknown).valid, true);
});
