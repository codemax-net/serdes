# SerDes conformance tests

## Adapter contract

Your module must export:

```js
export function serialize(value) { /* ... */ }
export function deserialize(payload) { /* ... */ }
```

Optional:

```js
export function clone(value) { /* ... */ }
```

The suite tests `serialize` + `deserialize` round trips.

## Run

```bash
npm test
```

Or point to another module:

```bash
SERDES_MODULE=./other-serdes.mjs node --test test/serdes.test.mjs
```

Node 20+ is recommended. Browser-only APIs are feature-detected and skipped when absent.
For full coverage of ImageData, DOMPoint, DOMRect and DOMMatrix, run the suite in a browser test environment as well.

## Contract decisions to review

Some assertions reflect native structured-clone semantics:
- RegExp `lastIndex` resets to 0.
- Clone graphs are independent but preserve internal aliasing/cycles.
- Functions and symbols are serialized; deserialization reconstructs them only when the corresponding `{ symbols, functions }` option is truthy.
- Weak collections and promises are rejected.

If your library intentionally extends or differs from native structured clone, revise those expected behaviors and document the divergence.
