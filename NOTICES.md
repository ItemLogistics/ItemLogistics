# Third-Party Software Notices

ItemLogistics is licensed under the [MIT licence](#mit-licence), Copyright (c) 2026 Jake Cozart and Copyright (c) 2026
LevelXStudios. A release package also contains the software below. Each entry names its version, its licence and where
it is in the package. The licence texts that are not files of the package are at the end.

## Node.js

Version 26.15.0, the program `node/node`. It runs the server.

**Copyright** Node.js contributors. All rights reserved.  
**License:** MIT, and the licences of the parts it contains (OpenSSL, ICU, V8, libuv and others), all in `node/LICENSE`  
https://github.com/nodejs/node

It also contains SQLite, which `node/LICENSE` does not name. SQLite is in the public domain:
https://www.sqlite.org/copyright.html

## npm packages in the server

They are built into `node/server.mjs`.

### hono

Version 5.0.3, the web framework of the server.

**Copyright** (c) 2021 - present, Yusuke Wada and Hono contributors  
**License:** [MIT](#mit-licence)  
https://github.com/honojs/hono

### @hono/node-server

Version 2.1.13, connects Hono with Node.js.

**Copyright** (c) 2022 - present, Yusuke Wada and Hono contributors  
**License:** [MIT](#mit-licence)  
https://github.com/honojs/node-server

### nodemailer

Version 10.6.10, sends the mails over SMTP.

**Copyright** (c) 2011-2023 Andris Reinman  
**License:** [MIT-0](#mit-0-licence)  
https://github.com/nodemailer/nodemailer

It contains punycode.js, Copyright Mathias Bynens (https://mathiasbynens.be/), [MIT](#mit-licence).

## .NET

Parts of the address checks in `node/server.mjs` (`server/src/lib/net-uri.ts` and `server/src/notify/webhook-url.ts` in the
repository) follow the .NET runtime. A test in the repository, which is not in the package, uses cases of ASP.NET Core.

**Copyright** (c) .NET Foundation and Contributors  
**License:** [MIT](#mit-licence)  
https://github.com/dotnet/runtime, https://github.com/dotnet/aspnetcore

## npm packages for PostgreSQL

They are built into `node/postgres.mjs`, which only a server with PostgreSQL reads.

### pg

Version 8.23.1, the client of PostgreSQL.

**Copyright** (c) 2010-2021 Brian Carlson  
**License:** [MIT](#mit-licence)  
https://github.com/brianc/node-postgres

### pg-connection-string

Version 2.14.1, reads addresses of databases.

**Copyright** (c) 2014 Iced Development  
**License:** [MIT](#mit-licence)  
https://github.com/brianc/node-postgres

### pg-int8

Version 1.0.1, reads large whole numbers.

**Copyright** (c) 2017 Charmander  
**License:** [ISC](#isc-licence)  
https://github.com/charmander/pg-int8

### pg-pool

Version 3.14.0, keeps connections open.

**Copyright** (c) 2017 Brian M. Carlson  
**License:** [MIT](#mit-licence)  
https://github.com/brianc/node-postgres

### pg-protocol

Version 1.16.1, the messages from and to PostgreSQL.

**Copyright** (c) 2010-2021 Brian Carlson  
**License:** [MIT](#mit-licence)  
https://github.com/brianc/node-postgres

### pg-types

Version 2.2.0, reads the values PostgreSQL sends.

**Copyright** (c) 2014 Brian M. Carlson  
**License:** [MIT](#mit-licence)  
https://github.com/brianc/node-pg-types

### pgpass

Version 1.0.5, reads files with passwords, which ItemLogistics does not use.

**Copyright** (c) 2013-2016 Hannes Hörl  
**License:** [MIT](#mit-licence)  
https://github.com/hoegaarden/pgpass

### postgres-array

Version 2.0.0, reads lists.

**Copyright** (c) Ben Drucker  
**License:** [MIT](#mit-licence)  
https://github.com/bendrucker/postgres-array

### postgres-bytea

Version 1.0.1, reads binary data.

**Copyright** (c) Ben Drucker  
**License:** [MIT](#mit-licence)  
https://github.com/bendrucker/postgres-bytea

### postgres-date

Version 1.0.7, reads dates.

**Copyright** (c) Ben Drucker  
**License:** [MIT](#mit-licence)  
https://github.com/bendrucker/postgres-date

### postgres-interval

Version 1.2.0, reads spans of time.

**Copyright** (c) Ben Drucker  
**License:** [MIT](#mit-licence)  
https://github.com/bendrucker/postgres-interval

### split2

Version 4.2.0, cuts a text into lines.

**Copyright** (c) 2014-2018 Matteo Collina  
**License:** [ISC](#isc-licence)  
https://github.com/mcollina/split2

### xtend

Version 4.0.2, puts objects together.

**Copyright** (c) 2012-2014 Raynos  
**License:** [MIT](#mit-licence)  
https://github.com/Raynos/xtend

## Libraries of the pages

They are in `wwwroot/lib`.

### bootstrap

Version 5.3.9 in `wwwroot/lib/bootstrap`.

**Copyright** (c) 2011-2026 The Bootstrap Authors  
**License:** [MIT](#mit-licence)  
https://github.com/twbs/bootstrap

Its script contains Popper (@popperjs/core), Copyright (c) 2019 Federico Zivolo, [MIT](#mit-licence),
https://github.com/floating-ui/floating-ui.

### bootstrap-icons

Version 1.13.2 in `wwwroot/lib/bootstrap-icons`.

**Copyright** (c) 2019-2024 The Bootstrap Authors  
**License:** [MIT](#mit-licence)  
https://github.com/twbs/icons

### jsbarcode

Version 3.12.3 in `wwwroot/lib/jsbarcode`. It draws the barcodes on labels.

**Copyright** (c) 2016 Johan Lindell  
**License:** MIT, text in `wwwroot/lib/jsbarcode/LICENSE`  
https://github.com/lindell/JsBarcode

### qrcode

Version 1.5.1 in `wwwroot/lib/qrcode`. It draws the QR codes on labels.

**Copyright** (c) 2012 Ryan Day  
**License:** MIT, text in `wwwroot/lib/qrcode/LICENSE`  
https://github.com/soldair/node-qrcode

It contains dijkstrajs, Copyright (C) 2008 Wyatt Baldwin, [MIT](#mit-licence), https://github.com/tcort/dijkstrajs, and
encode-utf8 by Linus Unnebäck, [MIT](#mit-licence), https://github.com/LinusU/encode-utf8.

### zbar-wasm

@undecaf/zbar-wasm, the ZBar barcode reader as WebAssembly. Version 0.11.0, unchanged, in `wwwroot/lib/zbar-wasm`. It reads
barcodes with the camera in browsers without the BarcodeDetector API. Both files can be replaced by another build.

**Copyright** (C) 2007-2011 Jeff Brown (ZBar); (C) 1999-2009 Timothy B. Terriberry (the QR code reader in it);
(C) 1994-2008 The Xiph.Org Foundation (parts of the bit stream reader); (C) 1991-1995 Henry Minsky (the Reed-Solomon decoder);
F. Kasper (zbar-wasm)  
**License:** LGPL-2.1 or later, text in `wwwroot/lib/zbar-wasm/LICENSE`  
https://github.com/undecaf/zbar-wasm

The file `COPYING` of ZBar 0.23.90 says, here without the mail addresses:

> The ZBar Bar Code Reader is Copyright (C) 2007-2011 Jeff Brown
>
> The QR Code reader is Copyright (C) 1999-2009 Timothy B. Terriberry
>
> You can redistribute this library and/or modify it under the terms of the GNU Lesser General Public License as published by
> the Free Software Foundation; either version 2.1 of the License, or (at your option) any later version.
>
> This library is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty
> of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
>
> See the GNU Lesser General Public License for more details.
>
> You should have received a copy of the GNU Lesser General Public License along with this library; if not, write to the Free
> Software Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA
>
> ISAAC is based on the public domain implementation by Robert J. Jenkins Jr., and is itself public domain.
>
> Portions of the bit stream reader are copyright (C) The Xiph.Org Foundation 1994-2008, and are licensed under a BSD-style
> license.
>
> The Reed-Solomon decoder is derived from an implementation (C) 1991-1995 Henry Minsky, and is licensed under the LGPL with
> permission.

ZBar does not bring the text of that BSD-style license. The code comes from libogg, as `zbar/qrcode/qrdec.c` says, and libogg has the
[BSD-3-Clause licence](#bsd-3-clause-licence).

The compiler added parts of its own libraries to both files:

| Parts | Copyright | Licence |
| --- | --- | --- |
| Emscripten 3.1.44 | (c) 2010-2014 Emscripten authors; parts from Node.js: Joyent, Inc. and other Node contributors | [MIT](#mit-licence) |
| musl, the C library in Emscripten | (c) 2005-2020 Rich Felker, et al.; mathematical functions: (c) 1993, 2004 Sun Microsystems, (c) 2003-2011 David Schultz, (c) 2003-2009 Steven G. Kargl, (c) 2003-2009 Bruce D. Evans, (c) 2008 Stephen L. Moshier, (c) 2017-2018 Arm Limited | [MIT](#mit-licence) |
| compiler-rt of LLVM, in Emscripten | (c) 2009-2019 the contributors listed in its CREDITS.TXT | Apache License 2.0 with LLVM Exceptions |

The source code is in `zbar-wasm-0.11.0-source.tar.gz` (SHA-256
`d3181aa234eab28ad338ac6f05bcb80879dcbd78a2d99dada3b95a599e0c39db`), which lies beside the package on the page of each release. It holds
the two sources that `zbar.wasm` and `index.js` were built from:

- zbar-wasm 0.11.0, commit c04ab59682681e27a24b36b36084806437a5d224 of https://github.com/undecaf/zbar-wasm.
- ZBar 0.23.90, `zbar-0.23.90.tar.gz` from https://linuxtv.org/downloads/zbar/zbar-0.23.90.tar.gz, which the `Makefile` of
  zbar-wasm fetches.

## Swagger UI

Version 5.34.1 in `node/api-docs`. It shows the document of the Public API.

**Copyright** 2020-2021 SmartBear Software Inc.  
**License:** Apache License 2.0, text in `node/api-docs/LICENSE`  
https://github.com/swagger-api/swagger-ui

Changed files: `index.html` and `index.js` come from Swashbuckle.AspNetCore.SwaggerUI, Copyright (c) 2016 Richard Morris,
[MIT](#mit-licence), https://github.com/domaindrivendev/Swashbuckle.AspNetCore, with the title and the address of the
document filled in. In `swagger-ui.css` the reference to its source map is taken out.

Its scripts and its style sheet contain these parts, listed for version 5.34.1. The text of the Apache License 2.0 is in
`node/api-docs/LICENSE`.

| Parts | Copyright | Licence |
| --- | --- | --- |
| apg-lite 1.0.5 | (c) 2023 Lowell D. Thomas | [BSD-2-Clause](#bsd-2-clause-licence) |
| autolinker 3.16.2 | (c) 2014 Gregory Jacobs | [MIT](#mit-licence) |
| available-typed-arrays 1.0.7 | (c) 2020 Inspect JS | [MIT](#mit-licence) |
| @babel/runtime 7.27.0, @babel/runtime-corejs3 7.27.1 | (c) 2014-present Sebastian McKenzie and other contributors; regenerator-runtime in it: (c) 2014-present Facebook, Inc. | [MIT](#mit-licence) |
| base64-js 1.5.1 | (c) 2014 Jameson Little | [MIT](#mit-licence) |
| buffer 6.0.3 | (c) Feross Aboukhadijeh, and other contributors | [MIT](#mit-licence) |
| call-bind-apply-helpers 1.0.2, call-bound 1.0.3, es-define-property 1.0.1, es-errors 1.3.0, es-object-atoms 1.1.1, possible-typed-array-names 1.1.0 | (c) 2024 Jordan Harband | [MIT](#mit-licence) |
| call-bind 1.0.8, get-intrinsic 1.2.7 | (c) 2020 Jordan Harband | [MIT](#mit-licence) |
| classnames 2.5.1 | (c) 2018 Jed Watson | [MIT](#mit-licence) |
| copy-to-clipboard 3.3.3 | (c) 2017 sudodoki | [MIT](#mit-licence) |
| core-js-pure 3.40.0 | (c) 2014-2025 Denis Pushkarev | [MIT](#mit-licence) |
| css.escape 1.5.1 | Mathias Bynens | [MIT](#mit-licence) |
| deep-extend 0.6.0 | (c) 2013-2018 Viacheslav Lotsmanov | [MIT](#mit-licence) |
| deepmerge 4.3.1 | (c) 2012 James Halliday, Josh Duff, and other contributors | [MIT](#mit-licence) |
| define-data-property 1.1.4, typed-array-buffer 1.0.3 | (c) 2023 Jordan Harband | [MIT](#mit-licence) |
| dompurify 3.4.17 | (c) Cure53 and other contributors | Apache License 2.0 or Mozilla Public License 2.0 |
| drange 1.1.1 | (c) 2014 David Tudury | [MIT](#mit-licence) |
| dunder-proto 1.0.1, math-intrinsics 1.1.0 | (c) 2024 ECMAScript Shims | [MIT](#mit-licence) |
| events 3.3.0 | Joyent, Inc. and other Node contributors | [MIT](#mit-licence) |
| fast-json-patch 3.1.1 | (c) 2013-2022 Joachim Wester | [MIT](#mit-licence) |
| fault 1.0.4 | (c) 2015 Titus Wormer | [MIT](#mit-licence) |
| for-each 0.3.5 | (c) 2012 Raynos | [MIT](#mit-licence) |
| format 0.2.2 | 2010-2014 Sami Samhuri | [MIT](#mit-licence) |
| function-bind 1.1.2 | (c) 2013 Raynos | [MIT](#mit-licence) |
| get-proto 1.0.1 | (c) 2025 Jordan Harband | [MIT](#mit-licence) |
| gopd 1.2.0 | (c) 2022 Jordan Harband | [MIT](#mit-licence) |
| hasown 2.0.2, set-function-length 1.2.2 | (c) Jordan Harband and contributors | [MIT](#mit-licence) |
| has-property-descriptors 1.0.2 | (c) 2022 Inspect JS | [MIT](#mit-licence) |
| has-symbols 1.1.0 | (c) 2016 Jordan Harband | [MIT](#mit-licence) |
| has-tostringtag 1.0.2 | (c) 2021 Inspect JS | [MIT](#mit-licence) |
| highlight.js 10.7.3 | (c) 2006 Ivan Sagalaev | [BSD-3-Clause](#bsd-3-clause-licence) |
| ieee754 1.2.1 | 2008 Fair Oaks Labs, Inc.; Feross Aboukhadijeh | [BSD-3-Clause](#bsd-3-clause-licence) |
| immutable 5.1.9 | (c) 2014-present Lee Byron and other contributors | [MIT](#mit-licence) |
| inherits 2.0.4 | (c) Isaac Z. Schlueter | [ISC](#isc-licence) |
| isarray 2.0.5 | (c) 2013 Julian Gruber | [MIT](#mit-licence) |
| is-callable 1.2.7, is-typed-array 1.1.15, which-typed-array 1.1.18 | (c) 2015 Jordan Harband | [MIT](#mit-licence) |
| js-file-download 0.4.12 | 2017 Kenneth Jiang | [MIT](#mit-licence) |
| js-yaml 4.3.2 | (c) 2011-2015 by Vitaly Puzrin | [MIT](#mit-licence) |
| lodash.debounce 4.0.8 | jQuery Foundation and other contributors; based on Underscore.js, Jeremy Ashkenas, DocumentCloud and Investigative Reporters & Editors | [MIT](#mit-licence) |
| lodash 4.18.1 | OpenJS Foundation and other contributors; based on Underscore.js, Jeremy Ashkenas, DocumentCloud and Investigative Reporters & Editors | [MIT](#mit-licence) |
| lowlight 1.20.0 | (c) 2016 Titus Wormer | [MIT](#mit-licence) |
| minim 0.23.8 | (c) 2014 Stephen Mizell | [MIT](#mit-licence) |
| neotraverse 1.0.1 | (c) Puru Vijay | [MIT](#mit-licence) |
| normalize.css 7.0.0 | (c) Nicolas Gallagher and Jonathan Neal | [MIT](#mit-licence) |
| openapi-path-templating 2.2.1 | 2023 Vladimír Gorej; a part of the grammar in it: The Linux Foundation | Apache License 2.0 |
| openapi-server-url-templating 1.3.0 | 2024 Vladimír Gorej; a part of the grammar in it: The Linux Foundation | Apache License 2.0 |
| process 0.11.10 | (c) 2013 Roman Shtylman | [MIT](#mit-licence) |
| prop-types 15.8.1 | (c) 2013-present Facebook, Inc. | [MIT](#mit-licence) |
| querystringify 2.2.0, requires-port 1.0.0, url-parse 1.5.10 | (c) 2015 Unshift.io, Arnout Kazemier and the contributors | [MIT](#mit-licence) |
| ramda-adjunct 5.1.0 | 2017-2019 Vladimír Gorej and the Ramda Adjunct contributors | [BSD-3-Clause](#bsd-3-clause-licence) |
| ramda 0.30.1 | (c) 2013-2024 Scott Sauyet and Michael Hurley | [MIT](#mit-licence) |
| randexp 0.5.3, ret 0.2.2 | (c) 2011 by fent | [MIT](#mit-licence) |
| randombytes 2.1.0 | (c) 2017 crypto-browserify | [MIT](#mit-licence) |
| react-copy-to-clipboard 5.1.1, react-debounce-input 3.3.0 | (c) 2016 Nik Butenko | [MIT](#mit-licence) |
| react-immutable-proptypes 2.2.0 | (c) 2015 James Burnett | [MIT](#mit-licence) |
| react-immutable-pure-component 2.2.2 | (c) 2017 Piotr Tomasz Monarski | [MIT](#mit-licence) |
| react 18.3.1, react-dom 18.3.1, scheduler 0.23.2 | (c) Facebook, Inc. and its affiliates | [MIT](#mit-licence) |
| react-redux 9.3.0, redux 5.0.1 | (c) 2015-present Dan Abramov | [MIT](#mit-licence) |
| react-syntax-highlighter 16.0.0 | (c) 2019 Conor Hastings | [MIT](#mit-licence) |
| readable-stream 3.6.2, string_decoder 1.3.0 | Node.js contributors; Joyent, Inc. and other Node contributors | [MIT](#mit-licence) |
| remarkable 2.0.1 | (c) 2014-2016 Jon Schlinkert; (c) 2014 Jon Schlinkert, Vitaly Puzrin | [MIT](#mit-licence) |
| repeat-string 1.6.1 | (c) 2014-2016 Jon Schlinkert | [MIT](#mit-licence) |
| reselect 5.1.1 | (c) 2015-2018 Reselect Contributors | [MIT](#mit-licence) |
| safe-buffer 5.2.1 | (c) Feross Aboukhadijeh | [MIT](#mit-licence) |
| serialize-error 8.1.0 | (c) Sindre Sorhus | [MIT](#mit-licence) |
| sha.js 2.4.12 | (c) 2013-2018 sha.js contributors; (c) 1998-2009 Paul Johnston & Contributors | [MIT](#mit-licence) and [BSD-3-Clause](#bsd-3-clause-licence) |
| short-unique-id 5.3.2 | (c) 2018-2025 Short Unique ID Contributors | Apache License 2.0 |
| stream-browserify 3.0.0 | (c) James Halliday | [MIT](#mit-licence) |
| @swagger-api/apidom-ast 1.12.1, @swagger-api/apidom-core 1.12.1, @swagger-api/apidom-error 1.12.1, @swagger-api/apidom-json-pointer 1.12.1, @swagger-api/apidom-ns-json-schema-2019-09 1.12.1, @swagger-api/apidom-ns-json-schema-2020-12 1.12.1, @swagger-api/apidom-ns-json-schema-draft-4 1.12.1, @swagger-api/apidom-ns-json-schema-draft-6 1.12.1, @swagger-api/apidom-ns-json-schema-draft-7 1.12.1, @swagger-api/apidom-ns-openapi-3-0 1.12.1, @swagger-api/apidom-ns-openapi-3-1 1.12.1, @swagger-api/apidom-ns-openapi-3-2 1.12.1, @swagger-api/apidom-reference 1.12.1 | 2020-2021 SmartBear Software Inc.; parts of it under MIT: (c) 2015 James Messinger, (c) GraphQL Contributors, (c) 2012 James Halliday, Josh Duff, and other contributors | Apache License 2.0 and [MIT](#mit-licence) |
| swagger-client 3.38.4 | 2020-2021 SmartBear Software Inc. | Apache License 2.0 |
| @swaggerexpert/cookie 2.0.2 | 2024 Vladimír Gorej | Apache License 2.0 |
| @swaggerexpert/json-pointer 2.10.2 | 2025 Vladimír Gorej; the grammar in it: (c) 2013 IETF Trust and the persons identified as the document authors | Apache License 2.0 and [BSD-2-Clause](#bsd-2-clause-licence) |
| tachyons-sass 4.9.5 | (c) 2015 @mrmrs | [MIT](#mit-licence) |
| @tanstack/react-virtual 3.14.10, @tanstack/virtual-core 3.17.8 | (c) 2021-present Tanner Linsley | [MIT](#mit-licence) |
| to-buffer 1.2.1 | (c) 2016 Mathias Buus | [MIT](#mit-licence) |
| toggle-selection 1.0.6 | sudodoki | [MIT](#mit-licence) |
| tslib 2.8.1 | (c) Microsoft Corporation | [0BSD](#0bsd-licence) |
| ts-mixer 6.0.4 | (c) 2024 Tanner Nielsen | [MIT](#mit-licence) |
| unraw 3.0.0 | (c) 2019 Ian Sanders | [MIT](#mit-licence) |
| use-sync-external-store 1.4.0 | (c) Meta Platforms, Inc. and affiliates | [MIT](#mit-licence) |
| util-deprecate 1.0.2 | (c) 2014 Nathan Rajlich | [MIT](#mit-licence) |
| xml-but-prettier 1.0.1 | (c) 2015 Jonathan Persson | [MIT](#mit-licence) |
| xml 1.0.1 | (c) 2011-2016 Dylan Greene | [MIT](#mit-licence) |
| zenscroll 4.0.2 | none, in the public domain | Unlicense, https://unlicense.org |

## Fonts of the pages

Inter and Manrope, SIL Open Font License 1.1. They are in `wwwroot/fonts`, with the text of the licence beside them.

## Names of the time zones

The names in `node/zones.json` come from the Unicode CLDR data.

**Copyright** (c) Unicode, Inc.  
**License:** Unicode License, text in the ICU part of `node/LICENSE`  
https://cldr.unicode.org/

## GHS hazard pictograms

The pictograms of the Globally Harmonized System (GHS) in `wwwroot/img/ghs` are the standard symbols published by the United
Nations and are in the public domain.  
https://unece.org/transport/dangerous-goods/ghs-pictograms

## Not in the package

### Data services

ItemLogistics can ask the free public services below. It sends a request only when somebody looks something up. The browser
loads product pictures from the servers these services link to. An admin can switch off the three barcode services and their
pictures under Settings > Modules > Online Product Lookup.

- **PubChem** (U.S. National Institutes of Health / National Library of Medicine): chemical safety data for the optional
  Safety Data Sheets module, https://pubchem.ncbi.nlm.nih.gov/
- **Open Library**: book details for ISBN barcodes, https://openlibrary.org/
- **UPC Item DB**: details of retail products, https://www.upcitemdb.com/
- **Open Food Facts**: details of food and drinks, https://world.openfoodfacts.org/

## Licence texts

The copyright lines are in the entries above.

### MIT licence

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy,
modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### MIT-0 licence

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy,
modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### BSD-3-Clause licence

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following
conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following
   disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
   disclaimer in the documentation and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products
   derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED
OF THE POSSIBILITY OF SUCH DAMAGE.

### BSD-2-Clause licence

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following
conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following
   disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
   disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

### ISC licence

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted,
provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.

### 0BSD licence

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
