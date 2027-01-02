# Changelog

What changes for the people who use or run AsciiDoCollab. Each version says whether it changes the
database schema, which matters when you [go back](docker/README.md#rollback), and whether an upgrade needs more than
the [usual steps](docker/README.md#upgrading).

## 0.9.0 (not released yet)

The first release. AsciiDoCollab is a web editor for your own server, where a team writes AsciiDoc together.

### What you can do

- **Write** with the page beside the source. The preview draws Mermaid, Graphviz and Vega diagrams and formulas. The
  editor completes images, includes and cross-references, and renames a section ID, an attribute or a file across the
  project. It checks spelling in nine languages and grammar in English.
- **Work together** in the same file, and see each other's cursors. Everyone is a Viewer, an Editor or an Owner of a
  project.
- **Review** with comments, suggested changes and tasks on a passage.
- **Export** to PDF or HTML in the browser, and change the look of the PDF with a theme editor.
- **Use Git** with GitHub, GitLab, Bitbucket Cloud and Bitbucket Data Center: commit, pull, push, switch branches and
  resolve conflicts.
- **Connect an AI assistant** over the Model Context Protocol (MCP). It reads the projects you choose and suggests
  changes. It edits files itself only where a project's owners allow that.

### Before you install

- This is not version 1.0, and it is not ready for production. Keep your documents in a Git repository as well.
- The images are for x86-64 servers.
- Invitations and password resets are sent by email, so you need a mail server (SMTP). You can
  [run without one](docker/README.md#running-without-email), but then people register themselves and nobody can reset a
  forgotten password or change their email address.
- With email, people who register themselves confirm their address first, unless you
  [turn this off](CONFIGURATION.md#verifying-email-addresses). The first account and invited people don't have to.
- The first account becomes the administrator, so register as soon as the server runs.
- AI assistants are off until an administrator turns them on. Then each project's owners decide for their project.

### Database and upgrade

This is the first database schema, and a new installation needs no extra step. If you run a version that you built from
the source, read [Moving from a source build to a release](docker/README.md#moving-from-a-source-build-to-a-release).

The [deployment guide](docker/README.md) has the steps to install, back up and upgrade.
