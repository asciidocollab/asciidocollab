# Contract: Setting facts

**Owner**: `packages/shared/src/render-config`, imported as `@asciidocollab/shared/theme` and not from the main entry point (research R15). Browser-safe, no I/O. **Users**: completion, hover, warnings, both views.

```ts
themeSettingFacts(contributed?): readonly SettingFact[]
findSetting(key, contributed?): { fact: SettingFact; family?: string } | undefined   // any spelling or older name
judgeValue(fact, value): Judgement   // the only place that says whether a value is accepted
judgeName(family, name, taken): NameJudgement   // the same for a role or admonition name; `taken` are the names of the theme and its parents
```

- `judgeValue` never rejects a value the renderer accepts. A `$variable` or arithmetic is `calculated`; its result is judged only when it is known.
- A key that matches nothing is judged by today's vocabulary rule, except that a name the converter certainly never reads, such as `page.margin-left`, is reported with the setting to use instead.
- `THEME_SETTINGS`, `themeSetting`, `isKnownThemeKey` and `isPlausibleThemeKey` are replaced, not kept beside the new functions.

**Files**

| File | Written by |
|---|---|
| `scripts/data/theme-docs.json`, not shipped | `pnpm --filter @asciidocollab/shared generate:theme-docs`, by hand, with network access |
| `theme-facts.generated.ts` | `generate:theme-facts`, from the file above and the gem |
| `theme-fact-corrections.ts` | People, each entry with a reason |
| `theme-labels.ts`, `theme-descriptions.ts` | People: labels, groups and common settings; descriptions |

**Checks**

| Check | Where |
|---|---|
| Every documented setting has a fact that agrees with the documentation or a correction | unit |
| Every fact has a group, a description, and a label unique within its group, part and side | unit |
| Every documentation link points to a page and anchor in the extracted documentation | unit |
| Regenerating changes nothing | existing generated-files gate job |
| The documentation file is for the same version as the vendored gem | same job |
| Accepted words, invalid values and their consequences match the renderer | engine |
