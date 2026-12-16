# Third-party code in this repo

Code copied into the repo rather than installed from npm. Each entry says where it came from, its licence, what we changed and how it is tested.

## QR Code generator library (TypeScript), Project Nayuki

- **Where:** `apps/events/components/qr/qrcodegen.ts`
- **Source:** https://github.com/nayuki/QR-Code-generator, file `typescript-javascript/qrcodegen.ts` on `master`, fetched 2026-12-16 (sha256 of the upstream file: `239c01a99206650266402e8fe5dd34739e7d4e7190df215412fa0d3e2365afa2`). Project page: https://www.nayuki.io/page/qr-code-generator-library
- **Licence:** MIT. The full notice is kept at the top of the file and copied below.
- **Why vendored:** the app needed a QR encoder for the sign-up link and new npm dependencies weren't approved. This one is small, has no dependencies and is widely used.
- **Our changes, all mechanical:** the `qrcodegen` namespace became ES module exports (`QrCode`, `QrSegment`, `Ecc`, `Mode`); `QrCode.Ecc` and `QrSegment.Mode` became the top-level `Ecc` and `Mode`; constructor parameter properties were written out as fields, so the file runs under Node's type stripping in the unit tests; an `eslint-disable` line keeps the upstream style. The algorithm, tables and comments are unchanged. A comment at the top of the file lists the same changes.
- **Tests:** `apps/events/tests/qrcodegen.test.ts` checks it module for module against six codes made by toqr, a separate MIT encoder that is already in the lockfile through Expo's CLI (`apps/events/tests/qr-fixtures.ts`; toqr is not imported by the app or the tests), and checks finder, timing and format bits against the standard.

```
Copyright (c) Project Nayuki. (MIT License)
https://www.nayuki.io/page/qr-code-generator-library

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:
- The above copyright notice and this permission notice shall be included in
  all copies or substantial portions of the Software.
- The Software is provided "as is", without warranty of any kind, express or
  implied, including but not limited to the warranties of merchantability,
  fitness for a particular purpose and noninfringement. In no event shall the
  authors or copyright holders be liable for any claim, damages or other
  liability, whether in an action of contract, tort or otherwise, arising from,
  out of or in connection with the Software or the use or other dealings in the
  Software.
```
