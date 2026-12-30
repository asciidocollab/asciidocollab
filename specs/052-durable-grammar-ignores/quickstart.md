# Quickstart

## Automated

```bash
cd packages/domain && npx jest grammar
pnpm --filter @asciidocollab/infrastructure test -- ignored-issue
pnpm --filter @asciidocollab/api test -- grammar
pnpm --filter @asciidocollab/web test -- harper ignored
```

## By hand

1. Open a project with English set and write `I have a grammer problem here.`
2. Ignore the issue. It disappears; reload, and it is still gone.
3. Add a paragraph above. It stays gone. Change `a` before `grammer` to `one`. It is shown again.
4. Open the document in two tabs, ignore a different issue in each, and reload. Both are gone.
5. Sign in as another member. That member sees every issue.
6. Block requests to `ignored-issues` in the browser tools and ignore an issue. It comes back, with a message.
