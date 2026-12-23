"use strict";

// ─── JSON Schema 校验器 (T-AML-001 P0) ────────────────────────────────────────
//
// 用途：内存条目 / 生命周期产物在写入前的结构自检（draft-07 子集）。
//
// 设计边界：
//   1. 纯同步函数，无外部依赖，不联网，不触碰文件系统。
//   2. 只实现白名单关键字；未列出的关键字一律忽略（不抛错、不失败）。
//   3. 隐私红线：错误对象只输出 path / keyword / message，绝不回显实例值。
//      错误信息里也不能出现被校验的内容，message 一律是规则本身的中文描述。
//   4. 不使用模板字符串（落盘转义友好），全部用字符串拼接。

const SUPPORTED_TYPES = Object.freeze([
  "object",
  "array",
  "string",
  "number",
  "integer",
  "boolean",
  "null",
]);

// 类型名到中文标签，用于生成错误描述
const TYPE_LABELS = Object.freeze({
  object: "对象",
  array: "数组",
  string: "字符串",
  number: "数字",
  integer: "整数",
  boolean: "布尔值",
  null: "空值",
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;
const EMAIL_RE = /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// 稳定序列化：对象键排序，用于深比较（const / enum / uniqueItems）
function stableStringify(value) {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (Array.isArray(value)) {
    const parts = value.map(stableStringify);
    return "[" + parts.join(",") + "]";
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    const parts = keys.map((k) => JSON.stringify(k) + ":" + stableStringify(value[k]));
    return "{" + parts.join(",") + "}";
  }
  if (typeof value === "number" && !Number.isFinite(value)) return "null";
  return JSON.stringify(value);
}

function deepEqual(a, b) {
  return stableStringify(a) === stableStringify(b);
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesType(instance, type) {
  switch (type) {
    case "object":
      return isPlainObject(instance);
    case "array":
      return Array.isArray(instance);
    case "string":
      return typeof instance === "string";
    case "number":
      return typeof instance === "number" && Number.isFinite(instance);
    case "integer":
      return typeof instance === "number" && Number.isFinite(instance) && Number.isInteger(instance);
    case "boolean":
      return typeof instance === "boolean";
    case "null":
      return instance === null;
    default:
      // 未知类型名一律忽略
      return true;
  }
}

function typeLabel(type) {
  return TYPE_LABELS[type] || type;
}

// 属性路径拼接：根为 "$"，属性为 "$.foo"，数组元素为 "$.items[0]"
function childPath(base, key) {
  return base + "." + key;
}

function indexPath(base, index) {
  return base + "[" + index + "]";
}

function pushError(errors, path, keyword, message) {
  errors.push({ path: path, keyword: keyword, message: message });
}

// ─── format 校验 ────────────────────────────────────────────────────────────

function isValidDate(value) {
  if (!DATE_RE.test(value)) return false;
  const parts = value.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  // UTC 往返校验：非法日期（如 2026-02-30）会被 Date.UTC 归一化，因此逐字段比对
  const ts = Date.UTC(year, month - 1, day);
  const d = new Date(ts);
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function isValidDateTime(value) {
  if (!DATE_TIME_RE.test(value)) return false;
  // 时间段部分单独校验；日期部分复用 date 规则（含 UTC 往返）
  const datePart = value.slice(0, 10);
  if (!isValidDate(datePart)) return false;
  const timePart = value.slice(11);
  const m = /^(\d{2}):(\d{2}):(\d{2})/.exec(timePart);
  if (!m) return false;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  const second = Number(m[3]);
  if (hour > 23 || minute > 59 || second > 59) return false;
  return true;
}

function isValidEmail(value) {
  return EMAIL_RE.test(value);
}

// 只实现 date / date-time / email，其他 format 值一律忽略
function checkFormat(value, format) {
  if (format === "date") return isValidDate(value);
  if (format === "date-time") return isValidDateTime(value);
  if (format === "email") return isValidEmail(value);
  return true;
}

// ─── $ref 解析 ──────────────────────────────────────────────────────────────

// 仅支持文档内本地引用：#/$defs/name 与 #/definitions/name
function resolveRef(ref, scopes) {
  if (typeof ref !== "string") return null;
  const m = /^#\/(\$defs|definitions)\/([^/]+)$/.exec(ref);
  if (!m) return null;
  const container = m[1];
  const name = m[2];
  // 向根查找：scopes 由根到当前层级，逐个尝试 $defs / definitions
  for (let i = scopes.length - 1; i >= 0; i -= 1) {
    const scope = scopes[i];
    if (!isPlainObject(scope)) continue;
    const bucket = scope[container];
    if (isPlainObject(bucket) && hasOwn(bucket, name)) return bucket[name];
    const alt = container === "$defs" ? "definitions" : "$defs";
    const altBucket = scope[alt];
    if (isPlainObject(altBucket) && hasOwn(altBucket, name)) return altBucket[name];
  }
  return null;
}

// ─── 核心递归 ──────────────────────────────────────────────────────────────

function validateNode(instance, schema, path, scopes, errors) {
  if (schema === true || schema === undefined || schema === null) return;
  if (schema === false) {
    pushError(errors, path, "schema", "不允许任何值");
    return;
  }
  if (!isPlainObject(schema)) return;

  // 作用域链：从根到当前层级，逐层用于 $ref 的 $defs / definitions 查找
  const scopeChain = scopes.indexOf(schema) === -1 ? scopes.concat([schema]) : scopes;

  // $ref：draft-07 语义下 $ref 覆盖同级其他关键字
  if (hasOwn(schema, "$ref")) {
    const resolved = resolveRef(schema.$ref, scopeChain);
    if (resolved === null) {
      pushError(errors, path, "$ref", "无法解析的本地引用");
      return;
    }
    validateNode(instance, resolved, path, scopeChain, errors);
    return;
  }

  // type：命中失败后不再继续该节点的其他检查
  if (hasOwn(schema, "type")) {
    const spec = schema.type;
    const list = Array.isArray(spec) ? spec : [spec];
    const known = list.filter((t) => SUPPORTED_TYPES.includes(t));
    if (known.length > 0) {
      const ok = known.some((t) => matchesType(instance, t));
      if (!ok) {
        const labels = known.map(typeLabel).join(" 或 ");
        pushError(errors, path, "type", "值必须是" + labels);
        return;
      }
    }
  }

  if (hasOwn(schema, "const") && !deepEqual(instance, schema.const)) {
    pushError(errors, path, "const", "值必须等于指定常量");
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((v) => deepEqual(instance, v))) {
    pushError(errors, path, "enum", "值必须是枚举中的某个值");
  }

  // ── 字符串约束 ──
  if (typeof instance === "string") {
    if (typeof schema.minLength === "number" && instance.length < schema.minLength) {
      pushError(errors, path, "minLength", "字符串长度不足");
    }
    if (typeof schema.maxLength === "number" && instance.length > schema.maxLength) {
      pushError(errors, path, "maxLength", "字符串长度超出");
    }
    if (typeof schema.pattern === "string") {
      let re = null;
      try {
        re = new RegExp(schema.pattern);
      } catch (error) {
        re = null;
      }
      if (re && !re.test(instance)) {
        pushError(errors, path, "pattern", "不满足 pattern");
      }
    }
    if (typeof schema.format === "string" && !checkFormat(instance, schema.format)) {
      pushError(errors, path, "format", "不满足 format " + schema.format);
    }
  }

  // ── 数值约束 ──
  if (typeof instance === "number" && Number.isFinite(instance)) {
    if (typeof schema.minimum === "number" && instance < schema.minimum) {
      pushError(errors, path, "minimum", "数值小于允许的最小值");
    }
    if (typeof schema.maximum === "number" && instance > schema.maximum) {
      pushError(errors, path, "maximum", "数值大于允许的最大值");
    }
    if (typeof schema.exclusiveMinimum === "number" && instance <= schema.exclusiveMinimum) {
      pushError(errors, path, "exclusiveMinimum", "数值必须大于 exclusiveMinimum");
    }
    if (typeof schema.exclusiveMaximum === "number" && instance >= schema.exclusiveMaximum) {
      pushError(errors, path, "exclusiveMaximum", "数值必须小于 exclusiveMaximum");
    }
    if (typeof schema.multipleOf === "number" && schema.multipleOf !== 0) {
      const quotient = instance / schema.multipleOf;
      const nearest = Math.round(quotient);
      const tolerance = 1e-9 * Math.max(1, Math.abs(instance));
      if (Math.abs(instance - nearest * schema.multipleOf) > tolerance) {
        pushError(errors, path, "multipleOf", "数值必须是 multipleOf 的整数倍");
      }
    }
  }

  // ── 对象约束 ──
  if (isPlainObject(instance)) {
    const typeAllowsObject =
      !hasOwn(schema, "type") ||
      (Array.isArray(schema.type) ? schema.type : [schema.type]).includes("object");

    if (typeAllowsObject && Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === "string" && !hasOwn(instance, key)) {
          pushError(errors, childPath(path, key), "required", "缺少必填字段");
        }
      }
    }

    if (isPlainObject(schema.properties)) {
      for (const key of Object.keys(schema.properties)) {
        if (hasOwn(instance, key)) {
          validateNode(instance[key], schema.properties[key], childPath(path, key), scopeChain, errors);
        }
      }
    }

    const patternSchemas = isPlainObject(schema.patternProperties) ? schema.patternProperties : null;
    if (patternSchemas) {
      for (const key of Object.keys(instance)) {
        for (const pattern of Object.keys(patternSchemas)) {
          let re = null;
          try {
            re = new RegExp(pattern);
          } catch (error) {
            re = null;
          }
          if (re && re.test(key)) {
            validateNode(instance[key], patternSchemas[pattern], childPath(path, key), scopeChain, errors);
          }
        }
      }
    }

    if (hasOwn(schema, "additionalProperties")) {
      const extra = schema.additionalProperties;
      const covered = (key) => {
        if (isPlainObject(schema.properties) && hasOwn(schema.properties, key)) return true;
        if (patternSchemas) {
          for (const pattern of Object.keys(patternSchemas)) {
            let re = null;
            try {
              re = new RegExp(pattern);
            } catch (error) {
              re = null;
            }
            if (re && re.test(key)) return true;
          }
        }
        return false;
      };
      for (const key of Object.keys(instance)) {
        if (covered(key)) continue;
        if (extra === false) {
          pushError(errors, childPath(path, key), "additionalProperties", "不允许的额外属性");
        } else if (isPlainObject(extra)) {
          validateNode(instance[key], extra, childPath(path, key), scopeChain, errors);
        }
      }
    }
  }

  // ── 数组约束 ──
  if (Array.isArray(instance)) {
    if (typeof schema.minItems === "number" && instance.length < schema.minItems) {
      pushError(errors, path, "minItems", "数组元素数量不足");
    }
    if (typeof schema.maxItems === "number" && instance.length > schema.maxItems) {
      pushError(errors, path, "maxItems", "数组元素数量超出");
    }
    if (schema.uniqueItems === true) {
      const seen = new Map();
      let duplicated = false;
      for (const item of instance) {
        const key = stableStringify(item);
        if (seen.has(key)) {
          duplicated = true;
          break;
        }
        seen.set(key, true);
      }
      if (duplicated) {
        pushError(errors, path, "uniqueItems", "数组元素不得重复");
      }
    }
    if (Array.isArray(schema.items)) {
      const limit = Math.min(instance.length, schema.items.length);
      for (let i = 0; i < limit; i += 1) {
        validateNode(instance[i], schema.items[i], indexPath(path, i), scopeChain, errors);
      }
    } else if (isPlainObject(schema.items)) {
      for (let i = 0; i < instance.length; i += 1) {
        validateNode(instance[i], schema.items, indexPath(path, i), scopeChain, errors);
      }
    }
  }

  // ── 组合关键字 ──
  if (Array.isArray(schema.allOf)) {
    const failed = schema.allOf.some((sub) => !passes(instance, sub, scopeChain));
    if (failed) {
      pushError(errors, path, "allOf", "不满足 allOf 的全部分支");
    }
  }

  if (Array.isArray(schema.anyOf)) {
    const ok = schema.anyOf.some((sub) => passes(instance, sub, scopeChain));
    if (!ok) {
      pushError(errors, path, "anyOf", "不满足 anyOf 中的任一分支");
    }
  }

  if (Array.isArray(schema.oneOf)) {
    const matched = schema.oneOf.filter((sub) => passes(instance, sub, scopeChain)).length;
    if (matched === 0) {
      pushError(errors, path, "oneOf", "不满足 oneOf 的唯一匹配");
    } else if (matched > 1) {
      pushError(errors, path, "oneOf", "同时满足多个 oneOf 分支");
    }
  }

  if (hasOwn(schema, "not") && passes(instance, schema.not, scopeChain)) {
    pushError(errors, path, "not", "不应满足 not 子 schema");
  }

  // ── if / then / else ──
  if (hasOwn(schema, "if")) {
    const matched = passes(instance, schema.if, scopeChain);
    if (matched) {
      if (hasOwn(schema, "then")) {
        validateNode(instance, schema.then, path, scopeChain, errors);
      }
    } else if (hasOwn(schema, "else")) {
      validateNode(instance, schema.else, path, scopeChain, errors);
    }
  }
}

// 判断某个子 schema 是否通过（用于 anyOf / oneOf / not / if），不产生错误输出
function passes(instance, schema, scopes) {
  const probe = [];
  validateNode(instance, schema, "$", scopes.concat([schema]), probe);
  return probe.length === 0;
}

// ─── 对外接口 ──────────────────────────────────────────────────────────────

// 校验实例，返回 { valid, errors }；errors 元素为 { path, keyword, message }
function validate(instance, schema) {
  const errors = [];
  const root = isPlainObject(schema) ? schema : {};
  validateNode(instance, root, "$", [root], errors);
  return { valid: errors.length === 0, errors: errors };
}

// 校验实例，返回可读错误行数组："<path>: <keyword> <message>"
function validateMessages(instance, schema) {
  const result = validate(instance, schema);
  return result.errors.map((err) => err.path + ": " + err.keyword + " " + err.message);
}

module.exports = {
  validate: validate,
  validateMessages: validateMessages,
  SUPPORTED_TYPES: SUPPORTED_TYPES,
};
