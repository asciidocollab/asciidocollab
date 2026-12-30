# Changelog

What changes for the people who use or run AsciiDoCollab. Each version says whether it changes the
database schema, which matters when you [go back](docker/README.md#rollback), and whether an upgrade needs more than
the [usual steps](docker/README.md#upgrading).

## 0.9.0 (not released yet)

The first release.

- Several people edit an AsciiDoc document at once, with the rendered page beside the source.
- Comments, threads and tasks on a passage.
- Spelling and grammar checking of English text in the browser. An issue that you ignore stays ignored after an upgrade.
- PDF export in the browser, with an editor for the PDF theme, and HTML export.
- Git sync with GitHub, GitLab, Bitbucket Cloud and Bitbucket Data Center.
- AI assistants connect over the Model Context Protocol (MCP), once an administrator turns them on.
- Images for x86-64 servers, and an archive to install, upgrade and go back with.

**If you run a version built from the source:** read
[Moving from a source build to a release](docker/README.md#moving-from-a-source-build-to-a-release). The grammar issues
that people ignored in such a version are shown again, once. People who never confirmed their email address cannot sign
in until they do; the sign-in page sends them a new link, or you can
[turn this off](CONFIGURATION.md#verifying-email-addresses).
