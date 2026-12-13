# feathery-react

## Package manager
This project uses **yarn**. Always use `yarn add` / `yarn` instead of `npm install`.

## Public SDK docs
TSDoc on anything exported from `src/index.tsx` is public documentation: it is published as the SDK reference on the docs site (feathery-org/docs, generated with TypeDoc).

- `@category <name>` makes an export public. Top-level pages use `Setup`, `Components`, `Field values`, `Events & context` or `Login`. Members group under `Basics`, `Event handlers`, `Display`, `Customization` (Form props), `Form state`, `Navigation & validation`, `User & theme`, `Integrations` (form context) or `Comparison methods` (fields). A new top-level category also needs adding to `categoryOrder` in the docs repo's `typedoc/typedoc.json`.
- `@internal` hides it from the docs.
- `@deprecated <what to use instead>` renders it as deprecated.
- `@example` for code samples.
- Update the TSDoc in the same PR that changes the behaviour. PRs touching `src/` get a comment with the public docs diff and a preview link.
- The docs update automatically when the release workflow runs; never edit the generated pages in the docs repo by hand.
