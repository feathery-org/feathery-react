# @feathery/react

> React & JavaScript SDK for [Feathery](https://feathery.io)

[![NPM](https://img.shields.io/npm/v/@feathery/react.svg)](https://www.npmjs.com/package/@feathery/react)

Use this library to embed and extend Feathery forms in your React or JavaScript application.

## Documentation

For installation, API reference, and examples, see the [Feathery SDK Documentation](https://docs.feathery.io/develop/react).

## Subpath Exports

For optimal bundle size, import optional capabilities from their dedicated entrypoints:

- `@feathery/react` — Core form loader (`init`, `Form`, `renderAt`, field & session APIs)
- `@feathery/react/auth` — Authenticated form wrapper (`LoginForm`, `useAuthClient`)
- `@feathery/react/elements` — Form elements & styling helpers (`Elements`, `StyledContainer`, `resolveLabelStyle`, `getImageAltText`)
- `@feathery/react/logic` — Logic operator constants (`OPERATOR_CODE`)
- `@feathery/react/docx-editor` — Standalone document editor (`DocxEditor`)
- `@feathery/react/robin` — Assistant tool bridge (`createFormToolActions`)
- `@feathery/react/thumbnail-renderer` — Static step thumbnail renderer

## License

Proprietary — see the included `LICENSE` file for terms. Third-party open-source notices are listed in `THIRD_PARTY_LICENSES.txt`.
