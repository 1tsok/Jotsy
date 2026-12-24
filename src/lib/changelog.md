<!-- What users see in "What's new" after an update, and the GitHub release notes
     (scripts/latest-json.mjs takes the released version's part). Newest version first.
     Plain text only: "## version", "### heading", "- item". -->

## 1.9.0

### Bookmarks in code

- Ctrl+F2 or a click in the left margin bookmarks a line. F2 and Shift+F2 go to the next and the previous bookmark.
- Bookmarks stay after a restart. Right-click → Bookmarks has all the commands.
- With the cursor in code, F2 no longer renames the file. It still does in the files tree and in notes.

### Suggestions in code

- From the second letter, a list offers words from the file and, in Python, JavaScript, CSS, HTML, SQL and some others, from the language. Tab or Enter takes one, Esc closes the list.
- Settings → Editor → Suggestions leaves them to Ctrl+Space only.

### Same words and brackets in code

- With the cursor in a word, the same words in view are lightly marked. Select a word or an expression, and its like stand out clearly.
- The closest brackets around the cursor are marked, not only the ones right by it.
- A bracket without a pair is red.

### Comparing files

- The minimap marks the differences: red for text only on the left, green for text only on the right. Notes and plain text show it too while they're compared.
- In a long file, the strip on the minimap's right edge shows the differences of the whole file. Click one to go there.

### Big files

- Searching, typing and scrolling stay quick in files of tens of megabytes.
- The window no longer freezes while a big file opens. A followed log takes in only its new lines.

### Language of a file

- Click the language in the status bar to pick another, or plain text. It goes for all files with that extension; Auto goes back to the usual one.

### Finding whole words

- Whole word in the find bar leaves out longer words: frame no longer finds frames.

### Tabs

- The list of all tabs shows up only when the tabs don't fit, not after closing one of a few.

### What's new

- After an update, the sidebar corner shows what changed. About opens it again.

## 1.8.0

### Fonts and text size

- Settings → Appearance: choose the font for notes (System, Inter, Literata) and for code (Consolas, Cascadia, JetBrains Mono), their sizes, and the line spacing. Consolas is the new default for code.
- Ctrl+= and Ctrl+- or Ctrl+wheel make the text larger or smaller, Ctrl+0 brings its size back. Notes and code files keep separate sizes.
- Code files have a darker background and tighter lines; in the dark theme, so do code blocks in notes.
- Plain text files (.txt, .log) look like text: no line numbers, folding arrows or minimap.
