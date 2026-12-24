/**
* 	Human-readable structured-clone serializer (JSL3 extension)
*
*	version	: 1.0 
*	author	: dr. G.Metaxas
*	Copyright 2026 Ambianti B.V.
*	
*	Permission is hereby granted, free of charge, to any person obtaining a copy of this software and 
*	associated documentation files (the "Software"), to deal in the Software without restriction, 
*	including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, 
*	and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, 
*	subject to the following conditions:
*	
*	The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
*	
*	THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, 
*	INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. 
*	IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, 
*	WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE 
*	SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*	
*/

const TYPED_ARRAYS = {
	Int8Array, Uint8Array, Uint8ClampedArray,
	Int16Array, Uint16Array, Int32Array, Uint32Array,
	Float32Array, Float64Array, BigInt64Array, BigUint64Array
};
const ERRORS = { Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError };
const TYPE_TAGS = new Set([
	"null", "undefined", "boolean", "string", "number", "bigint", "@",
	"Function", "Symbol", "SymbolGlobal", "Boxed", "View",
	"Array", "Object", "Date", "RegExp", "Map", "Set", "Error",
	"ArrayBuffer", "SharedArrayBuffer", "File", "Blob", "ImageData",
	"FormData", "Headers", "URL", "URLSearchParams",
	"DOMPoint", "DOMRect", "DOMMatrix", "DOMException",
]);
const NODE_TAGS = new Set([
	"null", "undefined", "boolean", "string", "number", "bigint", "@",
]);

function dataCloneError(message = "Value could not be cloned.") {
    if (typeof DOMException === "function") {
        return new DOMException(message, "DataCloneError");
    }
    const error = new Error(message);
    error.name = "DataCloneError";
    return error;
}

function isNodeBuffer(value) {
    return typeof Buffer !== "undefined" && Buffer.isBuffer(value);
}

function isArrayIndex(key) {
    if (key === "0") return true;
    return /^[1-9]\d*$/.test(key);
}

function isMethodShorthand(source) {
    const match = /^(?:async\s+)?(?:\*\s*)?([A-Za-z_$][\w$]*)\s*\(/.exec(source);
    if (!match) return "";
    if (match[1] === "async" && /^async\s*\(/.test(source)) return "";
    return "shorthand";
}

function defineOwn(target, key, value, enumerable = true) {
    Object.defineProperty(target, key, {
        value,
        writable: true,
        enumerable,
        configurable: true,
    });
}

function bytesToBase64(bytes) {
    if (typeof bytes.toBase64 === "function") return bytes.toBase64();
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 0x2000) {
        chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x2000)));
    }
    return btoa(chunks.join(""));
}

function base64ToBytes(text) {
    if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(text);
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

function packetToText(packet) {
    if (typeof packet === "string") return packet;
    if (packet instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(packet));
    if (ArrayBuffer.isView(packet)) {
        return new TextDecoder().decode(new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength));
    }
    return String(packet);
}

function tagged(type, payload = true) {
    return { [type]: payload };
}

/**
 * Serializes a structured-clone-like value graph to indented JSON text.
 * Plain objects, arrays, strings, booleans, and ordinary finite numbers are
 * written as ordinary JSON literals. Other typed values are single-key objects
 * whose key names the type and whose value carries its payload. Binary values
 * are stored as base64 strings.
 */
export async function serialize(root) {
    const seen = new Map();
    const records = [];

    function encodeBytes(uint8) {
      return bytesToBase64(uint8);
    }

    async function walk(val) {
      if (val === null) return tagged("null");
      const t = typeof val;
      if (t === "boolean") return val;
      if (t === "string") return val;
      if (t === "undefined") return tagged("undefined");
      if (t === "bigint") return tagged("bigint", val.toString());
      if (t === "number") {
        if (Number.isNaN(val)) return tagged("number", "NaN");
        if (val === Infinity) return tagged("number", "Infinity");
        if (val === -Infinity) return tagged("number", "-Infinity");
        if (Object.is(val, -0)) return tagged("number", "-0");
        return val;
      }
      if (seen.has(val)) return tagged("@", seen.get(val));
      const id = records.length;
      records.push(null);
      seen.set(val, id);

      if (t === "function") {
        const source = Function.prototype.toString.call(val);
        if (/^class\b/.test(source)) throw dataCloneError("class functions cannot be serialized");
        if (source.includes("[native code]")) throw dataCloneError("native functions cannot be serialized");
        records[id] = tagged("Function", [source, val.name ?? "", isMethodShorthand(source)]);
        return tagged("@", id);
      }
      if (t === "symbol") {
        const globalKey = Symbol.keyFor(val);
        records[id] = globalKey !== undefined
          ? tagged("SymbolGlobal", globalKey)
          : tagged("Symbol", val.description === undefined ? null : val.description);
        return tagged("@", id);
      }

      const tag = Object.prototype.toString.call(val);
      let entry;

      // --- Web API Static Data Types ---
      if (typeof File !== "undefined" && val instanceof File) {
        const buf = new Uint8Array(await val.arrayBuffer());
        entry = tagged("File", [val.name, val.type, val.lastModified, encodeBytes(buf)]);
      } else if (typeof Blob !== "undefined" && val instanceof Blob) {
        const buf = new Uint8Array(await val.arrayBuffer());
        entry = tagged("Blob", [val.type, encodeBytes(buf)]);
      } else if (typeof ImageData !== "undefined" && val instanceof ImageData) {
        const buf = new Uint8Array(val.data.buffer, val.data.byteOffset, val.data.byteLength);
        entry = tagged("ImageData", [val.width, val.height, encodeBytes(buf), val.colorSpace ?? null]);
      } else if (typeof URL !== "undefined" && val instanceof URL) {
        entry = tagged("URL", val.href);
      } else if (typeof URLSearchParams !== "undefined" && val instanceof URLSearchParams) {
        entry = tagged("URLSearchParams", val.toString());
      } else if (typeof FormData !== "undefined" && val instanceof FormData) {
        const items = [];
        for (const [k, v] of val.entries()) items.push([k, await walk(v)]);
        entry = tagged("FormData", items);
      } else if (typeof Headers !== "undefined" && val instanceof Headers) {
        entry = tagged("Headers", [...val.entries()]);
      } else if (typeof DOMPointReadOnly !== "undefined" && val instanceof DOMPointReadOnly) {
        entry = tagged("DOMPoint", [val.x, val.y, val.z, val.w]);
      } else if (typeof DOMRectReadOnly !== "undefined" && val instanceof DOMRectReadOnly) {
        entry = tagged("DOMRect", [val.x, val.y, val.width, val.height]);
      } else if (typeof DOMMatrixReadOnly !== "undefined" && val instanceof DOMMatrixReadOnly) {
        entry = tagged("DOMMatrix", [...val.toFloat64Array()]);

      // --- Core JS Built-in Types ---
      } else if (val instanceof Date) {
        const time = val.getTime();
        entry = tagged("Date", Number.isNaN(time) ? "Invalid Date" : time);
      } else if (val instanceof RegExp) {
        entry = tagged("RegExp", [val.source, val.flags]);
      } else if (val instanceof ArrayBuffer) {
        entry = tagged("ArrayBuffer", encodeBytes(new Uint8Array(val)));
      } else if (typeof SharedArrayBuffer !== "undefined" && val instanceof SharedArrayBuffer) {
        entry = tagged("SharedArrayBuffer", encodeBytes(new Uint8Array(val)));
      } else if (isNodeBuffer(val)) {
        const copy = new Uint8Array(val.byteLength);
        copy.set(val);
        entry = tagged("View", ["Uint8Array", await walk(copy.buffer), 0, copy.byteLength]);
      } else if (ArrayBuffer.isView(val)) {
        const constructorName = tag.slice(8, -1);
        entry = tagged("View", [constructorName, await walk(val.buffer), val.byteOffset, val.byteLength]);
      } else if (val instanceof Map) {
        const items = [];
        for (const [k, v] of val.entries()) items.push([await walk(k), await walk(v)]);
        entry = tagged("Map", items);
      } else if (val instanceof Set) {
        const items = [];
        for (const v of val.values()) items.push(await walk(v));
        entry = tagged("Set", items);
      } else if (typeof DOMException !== "undefined" && val instanceof DOMException) {
        entry = tagged("DOMException", [val.name, val.message]);
      } else if (val instanceof Error) {
        const errorName = typeof val.name === "string" && val.name ? val.name : "Error";
        const message = typeof val.message === "string" ? val.message : String(val.message ?? "");
        const stack = typeof val.stack === "string" ? val.stack : null;
        const causeNode = Object.hasOwn(val, "cause") ? await walk(val.cause) : null;
        const props = [];
        for (const [k, v] of Object.entries(val)) {
          if (k === "name" || k === "message" || k === "stack" || k === "cause") continue;
          props.push([k, await walk(v)]);
        }
        entry = tagged("Error", [errorName, message, stack, causeNode, props]);
      } else if (tag === "[object Number]" || tag === "[object Boolean]" || tag === "[object String]" || tag === "[object BigInt]") {
        entry = tagged("Boxed", [tag.slice(8, -1), await walk(val.valueOf())]);
      } else if (Array.isArray(val)) {
        const items = [];
        for (let i = 0; i < val.length; i++) {
          items.push(i in val ? await walk(val[i]) : null);
        }
        const props = [];
        for (const k of Object.keys(val)) {
          if (isArrayIndex(k) && Number(k) < val.length) continue;
          props.push([k, await walk(val[k])]);
        }
        const symbolProps = [];
        for (const sym of Object.getOwnPropertySymbols(val)) {
          if (!Object.prototype.propertyIsEnumerable.call(val, sym)) continue;
          symbolProps.push([await walk(sym), await walk(val[sym])]);
        }
        if (props.length || symbolProps.length) {
          entry = tagged("Array", [items, props, symbolProps]);
        } else {
          entry = items;
        }
      } else if (tag === "[object Object]") {
        const props = [];
        for (const [k, v] of Object.entries(val)) props.push([k, await walk(v)]);
        const symbolProps = [];
        for (const sym of Object.getOwnPropertySymbols(val)) {
          if (!Object.prototype.propertyIsEnumerable.call(val, sym)) continue;
          symbolProps.push([await walk(sym), await walk(val[sym])]);
        }
        if (symbolProps.length || (props.length === 1 && TYPE_TAGS.has(props[0][0]))) {
          // Use a typed "Object" wrapper when a plain literal would be ambiguous
          // with a typed value or needs symbol-keyed properties.
          entry = tagged("Object", [props, symbolProps]);
        } else {
          const literal = {};
          for (const [k, v] of props) defineOwn(literal, k, v);
          entry = literal;
        }
      } else {
        throw dataCloneError(`Unsupported value: ${tag}`);
      }

      records[id] = entry;
      return tagged("@", id);
    }

    const rootRef = await walk(root);
    // Packet layout is [VERSION, ...RECORDS]. Record 0 is always the root,
    // so primitive roots also occupy record 0; cycles refer back to it with
    // {"@": 0}. Records are entries after the version string.
    const isRecordRoot = rootRef && typeof rootRef === "object" && rootRef["@"] === 0;
    const packetRecords = isRecordRoot ? records : [rootRef, ...records];
    return formatJson(["@codemax/serdes 1.0", ...packetRecords]) + "\n";
}

/**
 * Returns true when a packet root entry is an inline node value rather than
 * a record body. Inline nodes are primitive literals or single-key tag objects
 * such as {"null": true}, {"number": "NaN"}, or {"@": id}.
 */
function isInlineNode(node) {
    if (node === null) return true;
    if (typeof node !== "object") return true;
    if (Array.isArray(node)) return false;
    const keys = Object.keys(node);
    return keys.length === 1 && NODE_TAGS.has(keys[0]);
}

/**
 * Compact indented JSON writer. Objects (including references and typed
 * one-key nodes) stay on one line whenever their serialized children do; arrays
 * are written one element per line.
 */
function formatJson(value, depth = 0) {
    const indent = "  ";
    const pad = indent.repeat(depth);
    const innerPad = pad + indent;
    if (value === null) return "null";
    if (typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) {
      if (value.length === 0) return "[]";
      const items = value.map(item => innerPad + formatJson(item, depth + 1)).join(",\n");
      return `[\n${items}\n${pad}]`;
    }
    const keys = Object.keys(value);
    if (keys.length === 0) return "{}";
    if (keys.length === 1) {
      const key = keys[0];
      const child = formatJson(value[key], depth + 1);
      if (!child.includes("\n")) return `{${JSON.stringify(key)}: ${child}}`;
      return `{\n${innerPad}${JSON.stringify(key)}: ${child}\n${pad}}`;
    }
    const entries = keys.map(key => `${innerPad}${JSON.stringify(key)}: ${formatJson(value[key], depth + 1)}`).join(",\n");
    return `{\n${entries}\n${pad}}`;
}

/**
 * Classifies a record entry as either a plain literal (object or array) or a
 * typed single-key object. A plain object containing exactly one property
 * whose key is a known type tag must be written using the typed "Object"
 * wrapper, so the one-key test is unambiguous for output produced by
 * serialize().
 */
function recordEntry(rec) {
    if (Array.isArray(rec)) {
      return { typed: false, type: "ArrayLiteral", payload: rec };
    }
    if (rec && typeof rec === "object") {
      const keys = Object.keys(rec);
      if (keys.length === 1 && TYPE_TAGS.has(keys[0])) {
        return { typed: true, type: keys[0], payload: rec[keys[0]] };
      }
    }
    return { typed: false, type: "Object", payload: rec };
}

/**
 * Deserializes a packet produced by serialize(). Text and UTF-8 byte packets
 * are accepted. Symbols and functions can be reconstructed or left as inert
 * descriptors. Both options are truthy flags: when truthy, symbols/functions
 * are reconstructed; when falsy they stay as inert descriptors.
 * @param {string|Uint8Array|ArrayBuffer} packet Serialized packet.
 * @param {object} [options] Reconstruction options.
 * @param {*} [options.symbols=false] Truthy to recreate Symbol values.
 * @param {*} [options.functions=false] Truthy to evaluate function source.
 */
export function deserialize(packet, {
    symbols = false,
    functions = false,
} = {}) {
    const packetData = JSON.parse(packetToText(packet));
    if (!Array.isArray(packetData) || packetData.length < 2) {
      throw new Error("Invalid serdes packet: expected [version, ...records]");
    }
    const [version, ...records] = packetData;
    if (version !== "@codemax/serdes 1.0") {
      throw new Error(`Unsupported serdes packet version: ${version}`);
    }
    if (records.length === 0) {
      throw new Error("Invalid serdes packet: missing root record");
    }

    const readBytes = (encoded) => {
      const bytes = base64ToBytes(encoded);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return copy;
    };

    const inertSymbol = (global, description) => Object.freeze({
      type: "SerializedSymbol",
      global,
      description,
    });

    const inertFunction = (source, name, shorthand) => Object.freeze({
      type: "SerializedFunction",
      name,
      source,
      shorthand,
    });

    const reconstructFunction = (source, name, shorthand) => shorthand
      ? new Function(`return ({ ${source} })[${JSON.stringify(name)}];`)()
      : new Function(`return (${source});`)();

    const instances = new Array(records.length);
    const entries = records.map(rec => isInlineNode(rec)
      ? { inline: true, payload: rec }
      : recordEntry(rec));

    const resolve = (node) => {
      if (node === null) return null;
      if (node === undefined) return undefined;
      if (typeof node === "boolean" || typeof node === "string" || typeof node === "number") {
        return node;
      }
      if (typeof node !== "object" || Array.isArray(node)) {
        throw new Error("Invalid serdes node");
      }
      const keys = Object.keys(node);
      if (keys.length !== 1) throw new Error("Invalid serdes node; expected one type tag");
      const tag = keys[0];
      const a = node[tag];
      if (tag === "null") return null;
      if (tag === "undefined") return undefined;
      if (tag === "boolean" || tag === "string") return a;
      if (tag === "number") {
        if (a === "NaN") return NaN;
        if (a === "Infinity") return Infinity;
        if (a === "-Infinity") return -Infinity;
        if (a === "-0") return -0;
        return a;
      }
      if (tag === "bigint") return BigInt(a);
      if (tag === "@") return instances[a];
      throw new Error(`Unknown serdes node tag: ${tag}`);
    };

    // Pass 1: Instantiate leaves and empty containers
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.inline) {
        instances[i] = resolve(entry.payload);
        continue;
      }
      const { typed, type, payload } = entry;

      if (!typed) {
        instances[i] = Array.isArray(payload) ? new Array(payload.length) : {};
        continue;
      }

      if (type === "Object") {
        instances[i] = {};
      } else if (type === "Array") {
        instances[i] = new Array(payload[0].length);
      } else if (type === "ArrayBuffer") {
        instances[i] = readBytes(payload).buffer;
      } else if (type === "SharedArrayBuffer") {
        const source = readBytes(payload);
        const shared = new SharedArrayBuffer(source.byteLength);
        new Uint8Array(shared).set(source);
        instances[i] = shared;
      } else if (type === "File") {
        instances[i] = new File([readBytes(payload[3])], payload[0], { type: payload[1], lastModified: payload[2] });
      } else if (type === "Blob") {
        instances[i] = new Blob([readBytes(payload[1])], { type: payload[0] });
      } else if (type === "ImageData") {
        const data = new Uint8ClampedArray(readBytes(payload[2]));
        instances[i] = payload[3] == null
          ? new ImageData(data, payload[0], payload[1])
          : new ImageData(data, payload[0], payload[1], { colorSpace: payload[3] });
      } else if (type === "URL") {
        instances[i] = new URL(payload);
      } else if (type === "URLSearchParams") {
        instances[i] = new URLSearchParams(payload);
      } else if (type === "FormData") {
        instances[i] = new FormData();
      } else if (type === "Headers") {
        instances[i] = new Headers(payload);
      } else if (type === "DOMPoint") {
        instances[i] = new DOMPoint(...payload);
      } else if (type === "DOMRect") {
        instances[i] = new DOMRect(...payload);
      } else if (type === "DOMMatrix") {
        instances[i] = new DOMMatrix(payload);
      } else if (type === "Date") {
        instances[i] = new Date(payload === "Invalid Date" || payload === null ? NaN : payload);
      } else if (type === "RegExp") {
        instances[i] = new RegExp(payload[0], payload[1]);
      } else if (type === "Map") {
        instances[i] = new Map();
      } else if (type === "Set") {
        instances[i] = new Set();
      } else if (type === "DOMException") {
        instances[i] = new DOMException(payload[1], payload[0]);
      } else if (type === "Error") {
        const errorName = payload[0];
        const ErrorCtor = Object.hasOwn(ERRORS, errorName) ? ERRORS[errorName] : Error;
        const err = new ErrorCtor(payload[1]);
        err.name = errorName;
        if (payload[2]) err.stack = payload[2];
        instances[i] = err;
      } else if (type === "Boxed") {
        instances[i] = Object(resolve(payload[1]));
      } else if (type === "SymbolGlobal") {
        instances[i] = symbols
          ? Symbol.for(payload)
          : inertSymbol(true, payload);
      } else if (type === "Symbol") {
        instances[i] = symbols
          ? Symbol(payload === null ? undefined : payload)
          : inertSymbol(false, payload);
      } else if (type === "Function") {
        instances[i] = functions
          ? reconstructFunction(payload[0], payload[1], payload[2])
          : inertFunction(payload[0], payload[1], payload[2]);
      } else if (type === "View") {
        // Instantiated after all ArrayBuffers exist.
      } else {
        throw new Error(`Unknown serdes record type: ${type}`);
      }
    }

    // Pass 1b: Instantiate views once their backing buffers exist
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.inline) continue;
      const { typed, type, payload } = entry;
      if (!typed || type !== "View") continue;
      const buffer = resolve(payload[1]);
      const constructorName = payload[0];
      if (constructorName === "DataView") {
        instances[i] = new DataView(buffer, payload[2], payload[3]);
      } else {
        const Ctor = Object.hasOwn(TYPED_ARRAYS, constructorName) ? TYPED_ARRAYS[constructorName] : null;
        if (!Ctor) throw new Error(`Unknown typed array constructor: ${constructorName}`);
        instances[i] = new Ctor(buffer, payload[2], payload[3] / Ctor.BYTES_PER_ELEMENT);
      }
    }

    // Pass 2: Populate recursive containers
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.inline) continue;
      const { typed, type, payload } = entry;
      const target = instances[i];

      if (!typed) {
        if (Array.isArray(payload)) {
          payload.forEach((item, idx) => { if (item !== null) target[idx] = resolve(item); });
        } else {
          for (const [k, v] of Object.entries(payload)) defineOwn(target, k, resolve(v));
        }
        continue;
      }

      if (type === "Object") {
        const [props, symbolProps] = payload;
        for (const [k, v] of props) defineOwn(target, k, resolve(v));
        for (const [k, v] of symbolProps ?? []) {
          const key = resolve(k);
          if (typeof key !== "symbol") continue;
          defineOwn(target, key, resolve(v));
        }
      } else if (type === "FormData") {
        for (const [k, v] of payload) target.append(k, resolve(v));
      } else if (type === "Map") {
        for (const [k, v] of payload) target.set(resolve(k), resolve(v));
      } else if (type === "Set") {
        for (const v of payload) target.add(resolve(v));
      } else if (type === "Array") {
        payload[0].forEach((item, idx) => { if (item !== null) target[idx] = resolve(item); });
        for (const [k, v] of payload[1] ?? []) defineOwn(target, k, resolve(v));
        for (const [k, v] of payload[2] ?? []) {
          const key = resolve(k);
          if (typeof key !== "symbol") continue;
          defineOwn(target, key, resolve(v));
        }
      } else if (type === "Error") {
        if (payload[3] !== null && payload[3] !== undefined) {
          Object.defineProperty(target, "cause", {
            value: resolve(payload[3]),
            writable: true,
            enumerable: false,
            configurable: true,
          });
        }
        for (const [k, v] of payload[4] ?? []) defineOwn(target, k, resolve(v));
      }
    }

    return instances[0];
}
