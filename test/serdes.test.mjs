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

import test from "node:test";
import assert from "node:assert/strict";

// Adapter contract:
//   SERDES_MODULE=./your-serdes.mjs node --test serdes.test.mjs
// Module must export serialize(value) and deserialize(payload).
// Optional export: clone(value).
const modulePath = process.env.SERDES_MODULE ?? new URL("../serdes.mjs", import.meta.url).href;
const serdes = await import(modulePath);
const { serialize, deserialize } = serdes;

assert.equal(typeof serialize, "function", "SERDES_MODULE must export serialize(value)");
assert.equal(typeof deserialize, "function", "SERDES_MODULE must export deserialize(payload)");

async function roundTrip(value) {
  return deserialize(await serialize(value));
}

function assertBytesEqual(actual, expected) {
  assert.ok(actual instanceof ArrayBuffer, "expected ArrayBuffer");
  assert.notStrictEqual(actual, expected, "buffer must be independently cloned");
  assert.equal(actual.byteLength, expected.byteLength);
  assert.deepEqual([...new Uint8Array(actual)], [...new Uint8Array(expected)]);
}

function assertTypedArray(actual, expected) {
  assert.equal(actual.constructor, expected.constructor);
  assert.equal(actual.length, expected.length);
  assert.equal(actual.byteOffset, expected.byteOffset);
  assert.equal(actual.byteLength, expected.byteLength);
  assert.deepEqual([...actual], [...expected]);
}

function assertURLLike(actual, expected) {
  assert.equal(actual.href, expected.href);
  assert.equal(actual.protocol, expected.protocol);
  assert.equal(actual.host, expected.host);
  assert.equal(actual.pathname, expected.pathname);
  assert.equal(actual.search, expected.search);
  assert.equal(actual.hash, expected.hash);
}

function bytesOf(blob) {
  return blob.arrayBuffer().then((b) => [...new Uint8Array(b)]);
}

test("primitive values and numeric edge cases", async () => {
  for (const value of [
    null, undefined, true, false, "", "hello", 0, -0, 1, -1,
    NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER,
    Number.MIN_SAFE_INTEGER, 1n, -1n, 0n, 10n ** 100n
  ]) {
    const copy = await roundTrip(value);
    if (typeof value === "number" && Number.isNaN(value)) assert.ok(Number.isNaN(copy));
    else assert.equal(copy, value);
  }
  assert.ok(Object.is(await roundTrip(-0), -0), "-0 must remain distinguishable from +0");
});

test("plain objects, arrays, sparse arrays, own undefined and null prototype", async () => {
  const sparse = new Array(5);
  sparse[2] = undefined;
  const input = {
    plain: { a: 1, b: "x" },
    array: [1, null, "z"],
    sparse,
    ownUndefined: undefined,
  };
  const copy = await roundTrip(input);
  assert.deepEqual(copy.plain, input.plain);
  assert.deepEqual(copy.array, input.array);
  assert.equal(copy.sparse.length, 5);
  assert.equal(0 in copy.sparse, false);
  assert.equal(1 in copy.sparse, false);
  assert.equal(2 in copy.sparse, true);
  assert.equal(copy.sparse[2], undefined);
  assert.equal("ownUndefined" in copy, true);

  const nullProto = Object.assign(Object.create(null), { x: 1 });
  const nullProtoCopy = await roundTrip(nullProto);
  assert.equal(nullProtoCopy.x, 1);
  // Prototype behavior is contract-specific; only assert null prototype if promised.
});

test("Date preserves timestamp and invalid-date state", async () => {
  for (const date of [new Date(0), new Date(-123456789), new Date("2024-02-29T12:34:56.789Z"), new Date(NaN)]) {
    const copy = await roundTrip(date);
    assert.ok(copy instanceof Date);
    assert.equal(copy.getTime(), date.getTime());
  }
});

test("RegExp preserves source and flags; structured-clone-compatible lastIndex reset", async () => {
  for (const re of [/abc/gi, /(?:)/u, /a.b/s, /x/m]) {
    re.lastIndex = 7;
    const copy = await roundTrip(re);
    assert.ok(copy instanceof RegExp);
    assert.equal(copy.source, re.source);
    assert.equal(copy.flags, re.flags);
    // Native structuredClone resets lastIndex. Change this assertion if your extension contract differs.
    assert.equal(copy.lastIndex, 0);
  }
});

test("BigInt survives as exact arbitrary precision", async () => {
  const values = [0n, -1n, 1n, 2n ** 256n, -(2n ** 256n)];
  assert.deepEqual(await roundTrip(values), values);
});

test("Map preserves entry order, keys, values and object-key identity", async () => {
  const key = { id: 1 };
  const map = new Map([[key, "value"], ["second", 2], [3, key]]);
  const copy = await roundTrip({ key, map });
  assert.ok(copy.map instanceof Map);
  assert.equal(copy.map.size, 3);
  assert.equal(copy.map.get(copy.key), "value");
  assert.equal(copy.map.get(3), copy.key);
  assert.deepEqual([...copy.map.keys()].map((k) => typeof k === "object" ? k.id : k), [1, "second", 3]);
});

test("Set preserves membership and insertion order", async () => {
  const obj = { x: 1 };
  const input = { obj, set: new Set([1, "a", obj]) };
  const copy = await roundTrip(input);
  assert.ok(copy.set instanceof Set);
  assert.equal(copy.set.size, 3);
  assert.deepEqual([...copy.set].slice(0, 2), [1, "a"]);
  assert.ok(copy.set.has(copy.obj));
});

test("Error preserves documented error fields and cause", async () => {
  const cause = new TypeError("inner");
  const input = new Error("outer", { cause });
  input.code = "E_TEST";
  const copy = await roundTrip(input);
  assert.ok(copy instanceof Error);
  assert.equal(copy.message, "outer");
  assert.equal(copy.name, "Error");
  assert.equal(copy.code, "E_TEST");
  assert.ok(copy.cause instanceof Error);
  assert.equal(copy.cause.message, "inner");
});

test("cycles and shared references are preserved throughout graph", async () => {
  const shared = { value: 42 };
  const root = { left: shared, right: shared, items: [shared, shared] };
  root.self = root;
  shared.parent = root;

  const copy = await roundTrip(root);
  assert.notStrictEqual(copy, root);
  assert.strictEqual(copy.self, copy);
  assert.strictEqual(copy.left, copy.right);
  assert.strictEqual(copy.left, copy.items[0]);
  assert.strictEqual(copy.items[0], copy.items[1]);
  assert.strictEqual(copy.left.parent, copy);
  assert.notStrictEqual(copy.left, shared);
});

test("Map and Set may participate in cycles", async () => {
  const node = {};
  const map = new Map();
  const set = new Set();
  node.map = map;
  node.set = set;
  map.set(node, set);
  set.add(node);
  set.add(map);
  map.set("self", map);
  set.add(set);

  const copy = await roundTrip(node);
  assert.strictEqual(copy.map.get(copy), copy.set);
  assert.ok(copy.set.has(copy));
  assert.ok(copy.set.has(copy.map));
  assert.strictEqual(copy.map.get("self"), copy.map);
  assert.ok(copy.set.has(copy.set));
});

test("ArrayBuffer bytes and clone isolation", async () => {
  const buffer = new ArrayBuffer(16);
  new Uint8Array(buffer).set([0, 1, 2, 3, 250, 251]);
  const copy = await roundTrip(buffer);
  assertBytesEqual(copy, buffer);
  new Uint8Array(copy)[0] = 99;
  assert.equal(new Uint8Array(buffer)[0], 0);
});

test("all available TypedArray constructors preserve type and values", async () => {
  const constructors = [
    Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array,
    Int32Array, Uint32Array, Float32Array, Float64Array,
    ...(typeof BigInt64Array !== "undefined" ? [BigInt64Array] : []),
    ...(typeof BigUint64Array !== "undefined" ? [BigUint64Array] : []),
  ];
  for (const Ctor of constructors) {
    const values = Ctor === BigInt64Array || Ctor === BigUint64Array
      ? [0n, 1n, -1n]
      : [0, 1, -1, 127.5];
    const original = new Ctor(values);
    const copy = await roundTrip(original);
    assertTypedArray(copy, original);
    if (original.buffer !== copy.buffer) {
      // For standalone view, independent backing storage is expected.
      copy[0] = Ctor === BigInt64Array || Ctor === BigUint64Array ? 9n : 9;
      assert.notEqual(original[0], copy[0]);
    }
  }
});

test("multiple views retain shared backing buffer, offsets and aliasing", async () => {
  const buffer = new ArrayBuffer(32);
  const a = new Uint8Array(buffer, 4, 8);
  const b = new DataView(buffer, 6, 12);
  a[2] = 55;
  const copy = await roundTrip({ buffer, a, b });

  assert.ok(copy.buffer instanceof ArrayBuffer);
  assert.notStrictEqual(copy.buffer, buffer);
  assert.strictEqual(copy.a.buffer, copy.buffer);
  assert.strictEqual(copy.b.buffer, copy.buffer);
  assert.equal(copy.a.byteOffset, 4);
  assert.equal(copy.b.byteOffset, 6);
  assert.equal(copy.a.byteLength, 8);
  assert.equal(copy.b.byteLength, 12);
  assert.equal(copy.b.getUint8(0), 55);

  copy.a[2] = 99;
  assert.equal(copy.b.getUint8(0), 99);
  assert.equal(a[2], 55);
});

test("DataView preserves bytes, offset and length", async () => {
  const buffer = new ArrayBuffer(20);
  new Uint8Array(buffer).set([1, 2, 3, 4, 5, 6]);
  const view = new DataView(buffer, 2, 8);
  const copy = await roundTrip(view);
  assert.ok(copy instanceof DataView);
  assert.equal(copy.byteOffset, 2);
  assert.equal(copy.byteLength, 8);
  assert.deepEqual([...new Uint8Array(copy.buffer)], [...new Uint8Array(buffer)]);
});

test("Blob preserves size, type and content", async () => {
  if (typeof Blob === "undefined") return;
  const blob = new Blob(["hello", new Uint8Array([0, 1, 255])], { type: "text/plain" });
  const copy = await roundTrip(blob);
  assert.ok(copy instanceof Blob);
  assert.equal(copy.size, blob.size);
  assert.equal(copy.type, blob.type);
  assert.deepEqual(await bytesOf(copy), await bytesOf(blob));
});

test("File preserves Blob content and documented metadata", async () => {
  if (typeof File === "undefined") return;
  const file = new File(["payload"], "hello.txt", {
    type: "text/plain",
    lastModified: 123456789,
  });
  const copy = await roundTrip(file);
  assert.ok(copy instanceof File);
  assert.equal(copy.name, file.name);
  assert.equal(copy.type, file.type);
  assert.equal(copy.lastModified, file.lastModified);
  assert.deepEqual(await bytesOf(copy), await bytesOf(file));
});

test("URL preserves normalized URL semantics", async () => {
  const url = new URL("https://User:pass@example.com:443/a/../b?q=hello%20world#frag");
  const copy = await roundTrip(url);
  assert.ok(copy instanceof URL);
  assertURLLike(copy, url);
  assert.equal(copy.username, url.username);
  assert.equal(copy.password, url.password);
});

test("URLSearchParams preserves duplicate keys and iteration order", async () => {
  const params = new URLSearchParams("a=1&b=two&a=3&space=hello+world");
  const copy = await roundTrip(params);
  assert.ok(copy instanceof URLSearchParams);
  assert.deepEqual([...copy.entries()], [...params.entries()]);
  assert.equal(copy.getAll("a").length, 2);
  copy.append("new", "value");
  assert.equal(params.has("new"), false);
});

test("FormData preserves ordered string and File/Blob entries", async () => {
  if (typeof FormData === "undefined") return;
  const fd = new FormData();
  fd.append("x", "one");
  fd.append("x", "two");
  if (typeof File !== "undefined") fd.append("upload", new File(["abc"], "a.txt", { type: "text/plain" }));
  else fd.append("upload", new Blob(["abc"], { type: "text/plain" }), "a.txt");

  const copy = await roundTrip(fd);
  assert.ok(copy instanceof FormData);
  assert.deepEqual([...copy.entries()].map(([k, v]) => [k, typeof v === "string" ? v : v.name]), [...fd.entries()].map(([k, v]) => [k, typeof v === "string" ? v : v.name]));
  assert.deepEqual(copy.getAll("x"), ["one", "two"]);
  copy.append("x", "three");
  assert.equal(fd.getAll("x").length, 2);
});

test("Headers preserves case-insensitive lookup and normalized values", async () => {
  if (typeof Headers === "undefined") return;
  const headers = new Headers([["X-Test", "  value  "], ["content-type", "text/plain"]]);
  const copy = await roundTrip(headers);
  assert.ok(copy instanceof Headers);
  assert.equal(copy.get("x-test"), headers.get("x-test"));
  assert.equal(copy.get("CONTENT-TYPE"), "text/plain");
  copy.set("x-test", "changed");
  assert.equal(headers.get("x-test"), "value");
});

test("ImageData preserves dimensions, color space and pixel data", async () => {
  if (typeof ImageData === "undefined") return;
  const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]);
  const original = new ImageData(data, 2, 1);
  const copy = await roundTrip(original);
  assert.ok(copy instanceof ImageData);
  assert.equal(copy.width, original.width);
  assert.equal(copy.height, original.height);
  assert.equal(copy.colorSpace, original.colorSpace);
  assert.deepEqual([...copy.data], [...original.data]);
  copy.data[0] = 0;
  assert.equal(original.data[0], 255);
});

test("DOMPoint preserves coordinates and operational methods", async () => {
  if (typeof DOMPoint === "undefined") return;
  const point = new DOMPoint(1, 2, 3, 4);
  const copy = await roundTrip(point);
  assert.ok(copy instanceof DOMPoint);
  for (const k of ["x", "y", "z", "w"]) assert.equal(copy[k], point[k]);
  assert.equal(copy.matrixTransform(new DOMMatrix()).x, point.x);
});

test("DOMRect preserves geometry and derived edges", async () => {
  if (typeof DOMRect === "undefined") return;
  const rect = new DOMRect(2, 3, 10, 20);
  const copy = await roundTrip(rect);
  assert.ok(copy instanceof DOMRect);
  for (const k of ["x", "y", "width", "height", "top", "right", "bottom", "left"]) {
    assert.equal(copy[k], rect[k]);
  }
});

test("DOMMatrix preserves matrix components and transforms", async () => {
  if (typeof DOMMatrix === "undefined") return;
  const matrix = new DOMMatrix().translate(10, 20).scale(2);
  const copy = await roundTrip(matrix);
  assert.ok(copy instanceof DOMMatrix);
  for (const k of ["a", "b", "c", "d", "e", "f", "m11", "m12", "m21", "m22", "m41", "m42"]) {
    assert.equal(copy[k], matrix[k]);
  }
  const p = new DOMPoint(1, 1).matrixTransform(copy);
  const q = new DOMPoint(1, 1).matrixTransform(matrix);
  assert.equal(p.x, q.x);
  assert.equal(p.y, q.y);
});

test("clone is isolated from original graph", async () => {
  const input = {
    obj: { n: 1 },
    map: new Map([["x", { n: 2 }]]),
    set: new Set([1, 2]),
    bytes: new Uint8Array([3, 4, 5]),
  };
  const copy = await roundTrip(input);
  copy.obj.n = 100;
  copy.map.get("x").n = 200;
  copy.set.add(3);
  copy.bytes[0] = 99;
  assert.equal(input.obj.n, 1);
  assert.equal(input.map.get("x").n, 2);
  assert.equal(input.set.has(3), false);
  assert.equal(input.bytes[0], 3);
});

test("native structuredClone differential for supported core types", async () => {
  if (typeof structuredClone !== "function") return;
  const shared = { n: 1 };
  const input = {
    array: [1, "x", NaN, -0, 5n],
    date: new Date(123456),
    regexp: /hello/gi,
    map: new Map([[shared, new Set([1, 2])]]),
    shared1: shared,
    shared2: shared,
    buffer: new Uint8Array([1, 2, 3]).buffer,
  };
  const native = structuredClone(input);
  const custom = await roundTrip(input);
  assert.equal(custom.array[0], native.array[0]);
  assert.equal(custom.array[1], native.array[1]);
  assert.ok(Number.isNaN(custom.array[2]));
  assert.ok(Object.is(custom.array[3], -0));
  assert.equal(custom.array[4], native.array[4]);
  assert.equal(custom.date.getTime(), native.date.getTime());
  assert.equal(custom.regexp.source, native.regexp.source);
  assert.equal(custom.regexp.flags, native.regexp.flags);
  assert.strictEqual(custom.shared1, custom.shared2);
  assert.equal(custom.map.size, native.map.size);
  assert.deepEqual([...new Uint8Array(custom.buffer)], [...new Uint8Array(native.buffer)]);
});

test("functions and symbols serialize with opt-in reconstruction", async () => {
  const shared = Symbol("shared");
  const input = {
    add: x => x + 1,
    method(x) { return x * 2; },
    globalSymbol: Symbol.for("ahi.test"),
    localSymbol: shared,
    sameLocalSymbol: shared,
    sharedAdd: null,
  };
  input.sharedAdd = input.add;

  const text = await serialize(input);
  assert.equal(typeof text, "string");

  const defaults = deserialize(text);
  assert.equal(defaults.add.type, "SerializedFunction");
  assert.equal(defaults.add.name, "add");
  assert.equal(defaults.globalSymbol.type, "SerializedSymbol");
  assert.equal(defaults.localSymbol.type, "SerializedSymbol");
  assert.equal(defaults.localSymbol.description, "shared");

  const noSymbols = deserialize(text, { symbols: false });
  assert.equal(noSymbols.add.type, "SerializedFunction");
  assert.equal(noSymbols.globalSymbol.type, "SerializedSymbol");
  assert.equal(noSymbols.localSymbol.type, "SerializedSymbol");
  assert.equal(noSymbols.localSymbol.description, "shared");

  const symbolsOnly = deserialize(text, { symbols: "yes" });
  assert.equal(symbolsOnly.globalSymbol, Symbol.for("ahi.test"));
  assert.equal(typeof symbolsOnly.localSymbol, "symbol");
  assert.equal(symbolsOnly.localSymbol.description, "shared");
  assert.strictEqual(symbolsOnly.localSymbol, symbolsOnly.sameLocalSymbol);
  assert.equal(symbolsOnly.add.type, "SerializedFunction");

  const functions = deserialize(text, { functions: true, symbols: true });
  assert.equal(typeof functions.add, "function");
  assert.equal(functions.add(2), 3);
  assert.equal(functions.method(3), 6);
  assert.strictEqual(functions.add, functions.sharedAdd);
  assert.equal(functions.globalSymbol, Symbol.for("ahi.test"));
});

test("unsupported values fail according to documented contract", async () => {
  const unsupported = [
    new WeakMap(),
    new WeakSet(),
    Promise.resolve(1),
  ];
  for (const value of unsupported) {
    await assert.rejects(() => serialize(value), undefined,
      `expected serializer to reject ${Object.prototype.toString.call(value)}`);
  }
});

test("unsupported nested value fails without corrupting subsequent calls", async () => {
  await assert.rejects(() => serialize({ ok: 1, bad: new WeakMap() }));
  const copy = await roundTrip({ ok: 2 });
  assert.equal(copy.ok, 2);
});

test("deep and wide structures round-trip", async () => {
  let root = {};
  let current = root;
  for (let i = 0; i < 500; i++) {
    current.next = {};
    current = current.next;
  }
  current.end = true;
  const copy = await roundTrip(root);
  current = copy;
  for (let i = 0; i < 500; i++) current = current.next;
  assert.equal(current.end, true);

  const wide = {};
  for (let i = 0; i < 5000; i++) wide["key" + i] = i;
  const wideCopy = await roundTrip(wide);
  assert.equal(wideCopy.key4999, 4999);
});
