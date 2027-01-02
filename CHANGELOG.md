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

An owner adds people to a project by any part of their name or by their whole email address; part of an address no
longer finds anybody, and the search shows addresses shortened. People who still have to confirm their address cannot be
added until they do. A program that adds members over the web API now sends the person's `userId` instead of an email
address, and names the project when it searches. How often one person may search for people, add them, and report a
refused administration page is limited; [the limits can be changed](CONFIGURATION.md#limits-per-person). The audit log
takes at most 60 refused requests of one person a minute, and the API's log says how many more there were. The logs of
the API and of Caddy no longer show what somebody searched for.

The web API refuses a request that changes something when a browser opens it as a page, as it does for the form of a web
page (`Sec-Fetch-Mode: navigate`). The app sends none, and programs that are no browser are not affected. A request that
is refused because of the page it comes from no longer counts for the limits of an address, and neither does one that
another website loads as an image or from a script.

The access token of a git import that failed is deleted at once, and the project it was for seven days later. This also
removes what earlier failed imports left behind; [the number of days can be changed](CONFIGURATION.md#cleaning-up-old-records).

When a folder moves while an AI assistant creates, uploads or moves a file into it, the assistant gets an error and no
file appears at the folder's new place, also when both happen at the same moment. An assistant also moves, renames,
edits, replaces or deletes a file only where it found it; when the file has moved since, the assistant gets an error.

When somebody deletes a file, everyone who has it open is told at once, can no longer type in it, and can copy its text.

Text that an AI assistant changes directly is marked at once. While somebody typed in the same file, the mark could be
missing until the text changed again or the page was reloaded. The editor also asks for the marks again when the server
could not be reached.

The text of a file or project that is deleted while it is being saved no longer stays on the server. It still can when
the collaboration server gets no answer from the database at that moment and is stopped within half a minute.

When the server stops in the middle of deleting a project, its files no longer stay behind: they are removed at the next
start, or are all there again when the project was not deleted yet. A project deleted while its files can not be removed
shows as deleted, and the log of the API says what was left. Files marked as deleted that the connected database knows
nothing about are kept in `.deleted-projects` in the project storage.

Somebody who leaves a file or closes the page disappears from the list of people and from the text at once. After a lost
connection you see the others again at once too. People no longer come and go in the list while the page is in the
background of their browser. Nobody stays hidden from the others any more because their editor had to change its
internal number many times. The cursors of the others also no longer stop following in your editor when that happens.

When an administrator removes somebody, the window opens at once and always shows the person whose "Remove" was pressed
last. Before, a slow answer about somebody else could put that person into the open window.

A click in the preview, an entry of the outline, a search result or a reference always opens its file at its own line.
The file could open at the line of an earlier click, or at the first of two clicks when the second came while it was
loading. In an empty file that was opened before, the first letter you type no longer ends up behind the others, and what you
write after "Bold" stands between its marks.
A search result in a theme opens the theme's text at that line; it opened the theme at the top. While the next file is
loading, the preview keeps showing the last one instead of an empty page.
The window that asks before a folder is deleted says how many files and folders go with it, and the number follows the
folder while the window is open. The window that asks before a member is removed from a project names the person.

Removing somebody now happens completely or not at all, also when the server stops in the middle. A list of projects
that changes meanwhile no longer leads to a half-done removal. A project that the person is creating at that moment goes
to the administrator or is not created; it could stay behind without an owner. The window says how many projects are
transferred, in a list that scrolls, and afterwards lists what was transferred and marks what was not on the first list.
Programs that use the web API now get the id and the name of each transferred project, not only the id.

A file whose text is missing in the project storage no longer opens as an empty one. The page says that the text is
missing and keeps trying, and the file can be deleted and created again.

A file that starts with a byte order mark, as some Windows programs write, works like any other: its first line can be a
title, an attribute or an include that is found, shown and renamed. The mark stays in the file and is not in the editor.

The preview differs from that of an older source build:

- The web preview looks like the exported HTML file, in the styles AsciiDoCollab and Asciidoctor: the same column, the
  line with the author and the revision, and the document's own styles, forms and dialogs, which no longer reach the app
  around the page. A checklist shows its boxes in every style, in the file too. The exported file now has the icons of
  admonitions in the Asciidoctor style, and the dark colors for their names.
- The line with the author and the revision, and the title of the exported file, show special characters as Asciidoctor
  does: `Smith & Co`, and no longer `Smith &amp; Co`.
  They and the language of the file are those of the document's header, also when a chapter sets its own. A document
  without a title and a manual page have no such line, as in Asciidoctor.
- `:noheader:` in the header of a document hides its title and the contents under it, and the name section of a manual
  page, in the preview and in the exported HTML file.
- `:compat-mode:` counts only in the header of a document, as AsciiDoc asks for. The preview ignores it further down;
  the PDF export still obeys it there.
- The preview no longer freezes on some input, and the PDF export no longer fails on it.
- Text that a document repeats has a limit in the preview and the HTML export: the values of attributes, captions, titles
  in cross references and passthroughs. Where it would make the page several books long, the preview shows the names of
  the attributes from then on, and says so. The HTML export has room for 16 times as much, which is about what a browser
  can write, and it too says when it leaves text out.
- An included file brings exactly its own lines, in the preview and in the PDF. An empty line no longer appears around
  it, so a paragraph, a list or a table goes on through an include, and a listing shows no extra line. **Leave an empty
  line between two includes of chapters:** without one, the title of the second can become part of the text above it.
- `leveloffset=1` on an include sets the level, and only `+1` or `-1` adds to the level above. A level offset in the
  project settings counts as well.
- `indent=` on an include works. An include directive behind a space is text, as in Asciidoctor.
- A missing file included with `opts=optional` leaves no message.
- Colors, folds, the outline, link checks and completion in the editor show titles, anchors and links as Asciidoctor
  renders them, also where an include or a condition decides about them. A chapter is previewed with the attributes and
  the level offset that hold where it is included.
- A heading that a level offset makes deeper than level 6 is a heading in the editor, the preview and the exports.
- Find usages, renaming a symbol and moving a file read titles, anchors and links as Asciidoctor does: in attribute
  values, in both branches of a condition, with the level offset and the attributes of the book. What only looks like a
  link, as in a listing, stays as it is. Of two titles with the same text, links follow the first.
- Renaming an attribute changes the conditions that ask for it as well (`ifdef`, `ifndef`, `endif`, `ifeval`), and find
  usages lists them. The page and the PDF are compared before anything is written: a rename that would change what they
  show is refused, with the place, and one that changes an id or a name with a meaning of its own (`toc`) is asked about
  first, as is one whose name has underscores that can be taken for emphasis (`my__name`). A name can now be changed to
  one that stands only in conditions or in a default, after such a question. A rename that stopped at a file it could not
  write can be repeated or taken back; after the page was reloaded, you are asked first.
- Moving a picture updates it in every branch of a condition, on the page and in the PDF, and in a chapter that only one
  of the two has.
- AI assistants get the outline of a file as Asciidoctor makes it from the files it includes, with titles of every
  level. An edit that names a section means the section they were shown.
- The PDF shows each attribute with the value it has at its line. A value that a document sets twice, or sets below its
  header, no longer counts for the whole PDF.
- Formulas in the PDF are read in the notation that `stem` names, as on the page: `:stem: latexmath` in the header or
  further down, the project settings, and `[stem,latexmath]` on a block. The preview now obeys the project settings too.
- `:pdf-theme:` in the header of a document can name a theme by its path (`themes/corp-theme.yml`), and `pdf-themesdir`
  is obeyed. The PDF of a document whose theme does not exist still has the default theme, but the export and the
  preview now say so.
- The editor shows each attribute with the value it has on the page at its line, and marks it as known only where text
  shows it. Where one has no value, a warning or a hint says why: it is set further down, a later chapter sets it, it
  needs a condition, or only the PDF has a value there. A setting below the header that counts only in the header
  (`:toc:`, `:doctype:`) gets a hint.
- The spelling and grammar checks leave out what the document does not show as text, also where an include or a
  condition decides about it.
- The PDF finds the pictures of a chapter that sets its own picture folder, or whose names hold an attribute with a
  different value in each chapter.
- The preview of a chapter tells apart what a condition sees and what the text sees, so an attribute set inside a
  sentence further up shows its value in the text without turning a condition on.
- Files are found behind a value that goes on in the next line, behind a name that an included file sets, and in
  included files that do not end in `.adoc`. A chapter that only the PDF has gets no warning about attributes that the
  PDF sets.
- A link in a formula, in an image map or in a Graphviz diagram opens in a new tab like any other link, in every browser.
  The preview and the HTML export keep an address in a formula only where they would keep it on a link in the text.
- In a book of many files, typing takes less time, and the PDF preview starts almost at once.
- The preview, the outline and the link checks of others show what somebody types after two seconds, also while that
  person never pauses.
- After a lost connection the editor loads changed files by itself and keeps showing the older ones until then. A file
  that does not arrive within 20 seconds no longer holds up the export, nor do many of them one after another; the
  export names them. So does the dialog that renames a symbol.
- *Next* and *Previous* in the Review tab pass over a suggestion that is just being accepted or rejected, and go on to
  the next file when the one they opened has nothing left.
- The Heading buttons leave the lines that open and close a block (`====`, `----`, `|===`) as they are. *Heading 4* and
  *Heading 5* on an empty line write a title to type over, because `====` alone opens an example block.
- Bold and the other style buttons find and remove a style in the words of a link, a cross-reference or a footnote, in an
  index term, in the text of an anchor, in curved quotes and in a quoted cell of a CSV table. When the same style is
  around a link and in its words, they remove one of the two and leave the other whole.
- Far down in a very large document, which the editor has not read up to there, a style button reads the section that the
  cursor is in. It removes the style there, and no longer writes marks inside marks.
- The editor colors `** Press **Save** now` as a list item with one bold word. Before, *Press* was bold and *Save* was not.
- The spelling checker passes over code in curved quotes and in an index term.
- The theme editor warns of a font only once it knows the files of the project. Before, it could first say that a font
  could not be loaded when the project does not have it.
- A page of the demo project that is open during an upgrade shows the new text, not the old and the new together. Pages
  opened with an older version have to be reloaded once.
- The editor reads a link, a cross-reference or a footnote to its end when its words have a role, as in
  `link:page.html[a [.red]#red# word]`. Before, it ended at the first `]`.
