# @codemax/serdes

Human-readable structured-clone serializer. The output is indented JSON with a
version header and base64-encoded binary payloads. It supports cycles, shared
references, core structured-clone types, [selected Web API types](#supported-types),
and optional function/symbol reconstruction. The type model follows
[the HTML structured clone algorithm on MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Structured_clone_algorithm),
with explicit extensions for functions, symbols, `FormData`, and a few other
Web API types.

## Install

```sh
npm install git+https://github.com/codemax-net/serdes.git
```

## Usage

```js
import { serialize, deserialize } from "@codemax/serdes";

const packet = await serialize({
  answer: 42,
  bytes: new Uint8Array([1, 2, 3]),
  form: formData,
});

const value = deserialize(packet);
```

`serialize(value)` is asynchronous because `Blob` and `File` payloads are read
via `arrayBuffer()`.

### Function and symbol reconstruction

By default, symbols and functions deserialize as inert descriptors. Pass truthy
`symbols` and/or `functions` options to reconstruct them:

```js
deserialize(packet);                                   // inert descriptors
deserialize(packet, { symbols: true });                // symbols only
deserialize(packet, { functions: true });              // functions only
deserialize(packet, { symbols: "yes", functions: 1 }); // both
```

Reconstructed functions are evaluated from their source text. Only deserialize
packets from trusted sources when `functions` is enabled.

## Format

Packets are UTF-8 JSON arrays: `[VERSION, ...RECORDS]`. Record 0 is always the
root value, so the root is the first element after the version.

```json
[
  "@codemax/serdes 1.0",
  {
    "answer": 42,
    "label": "ready"
  }
]
```

Strings, booleans, ordinary finite numbers, plain objects, and arrays are
ordinary JSON literals; other typed values are single-key objects whose key is
the type tag. Binary values are base64 strings inside the JSON records. Cycles
and shared references are represented by single-line record references
(`{ "@": id }`). A plain object whose single key collides with a type tag is
written using the explicit `"Object"` wrapper so it stays unambiguous. Arrays
with extra own properties or symbol-keyed properties use the explicit `"Array"`
wrapper; plain arrays use array literals.

## Example

`examples/all-types.json` contains one serialized graph covering every supported
record type.

## Tests

```sh
npm test
```

The conformance suite also accepts an alternate module via `SERDES_MODULE`.

## Supported types

The type model follows [MDN's structured clone algorithm](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Structured_clone_algorithm).
AHI-specific extensions and known differences are marked below.

### Core JavaScript

- `null`, `undefined`, booleans, strings
- finite numbers, `NaN`, `Infinity`, `-Infinity`, `-0`
- `BigInt` (tagged as a decimal string)
- plain objects, `Object.create(null)` objects
- arrays, sparse arrays, extra array properties, symbol-keyed properties
- `Date`, including invalid `Date`
- `RegExp` (source and flags; `lastIndex` resets as in structured clone)
- `Map`, `Set`
- boxed `Number`, `String`, `Boolean`, `BigInt`
- `Error` subclasses (`Error`, `EvalError`, `RangeError`, `ReferenceError`, `SyntaxError`, `TypeError`, `URIError`), preserving `name`, `message`, `stack`, `cause`, and extra enumerable properties

### Binary and buffers

- `ArrayBuffer`, `SharedArrayBuffer`
- `DataView`
- typed arrays: `Int8Array`, `Uint8Array`, `Uint8ClampedArray`, `Int16Array`, `Uint16Array`, `Int32Array`, `Uint32Array`, `Float32Array`, `Float64Array`, `BigInt64Array`, `BigUint64Array`
- shared backing buffers and view offsets/lengths are preserved
- bytes are stored as base64 strings in the JSON packet

### Web API types

- `Blob`, `File`
- `ImageData` (including `colorSpace`)
- `Headers`, `URL`, `URLSearchParams`
- `DOMException`
- `DOMPoint` / `DOMPointReadOnly`
- `DOMRect` / `DOMRectReadOnly`
- `DOMMatrix` / `DOMMatrixReadOnly`

Availability depends on the runtime. Browser-only types are feature-detected; in
Node, only the Web APIs Node itself provides are available.

### Extensions beyond structured clone

- `FormData` (not cloneable by the native algorithm, but preserved here with ordered string and `Blob`/`File` entries)
- functions (arrow, async, shorthand methods, async/generator shorthand; classes and native functions excluded)
- symbols (global and local, plus shared local-symbol identity)

Functions and symbols serialize as records and deserialize as inert descriptors
by default. Pass `{ symbols: true }` and/or `{ functions: true }` to reconstruct
them.

### Rejected values

- `WeakMap`, `WeakSet`, `Promise`
- functions that are classes or native code
- unsupported platform objects not listed above
- non-enumerable properties, property descriptors, getters/setters, and prototype chains are not preserved (matching structured clone)

Rejected values throw `DataCloneError`.
