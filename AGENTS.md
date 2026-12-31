# feathery-react

## Package manager
This project uses **yarn**. Always use `yarn add` / `yarn` instead of `npm install`.

## Public SDK docs
TSDoc on anything exported from `src/index.tsx` is public documentation: it is published as the SDK reference on the docs site (feathery-org/docs, generated with TypeDoc).

- `@category <name>` makes an export public. Top-level pages use `Setup`, `Components`, `Field values` or `Events & context`. Members group under `Basics`, `Event handlers`, `Display`, `Customization` (Form props), `Form state`, `Navigation & validation`, `Automation & data`, `Third-party integrations` (form context) or `Comparison methods` (fields). A new top-level page also needs a sidebar entry in the docs repo's `src/nav.json`, and a new category needs adding to `categoryOrder` in its `typedoc/typedoc.json`.
- `@internal` hides it from the docs. A form context, field or prop member with no doc comment is left out too. Customers read these comments, so describe what the member does for them.
- `@deprecated <what to use instead>` shows in editors and leaves it out of the docs, as does a `@param` description starting with "Deprecated".
- `@example` for code samples. The fence says who sees it: `tsx` is React, and `js` or `html` is the JavaScript SDK. `ts` is both. A `tsx` example is converted for the JavaScript SDK when it is a single `<Form … />`; add a `js` one next to anything else. Don't name one SDK in a comment the other one also shows.
- Update the TSDoc in the same PR that changes the behaviour. PRs touching `src/` get a comment with the public docs diff and a preview link.
- The docs update automatically when the release workflow runs; never edit the generated pages in the docs repo by hand.
