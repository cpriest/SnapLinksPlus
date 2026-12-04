# Snap Links Plus

Snap Links is a browser add-on that lets you lasso links, checkboxes, and other elements and do things with them.

**See our [website](https://cpriest.github.io/SnapLinksPlus/) for news, tutorials, release notes, etc.**

**Quick Tutorial:** Once installed, lasso elements on a page with the default settings: hold the right mouse button, drag the cursor over them, and release to click them (opening links, toggling checkboxes, etc.).

## Examples

### Example when links are lassoed

<img width="700" height="438" alt="image" src="https://github.com/user-attachments/assets/2c193e84-4ba0-4b93-b69c-7f42f9abeb2c" />

### Example when checkboxes and radio buttons are lassoed

<img width="533" height="161" alt="image" src="https://github.com/user-attachments/assets/5c155006-c291-49f3-aff0-1c8ca0f7ad61" />

### Test pages
The pages in the [test/](test/) folder, opened through html-preview (GitHub itself shows only their source):

* [Autoscroll](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/autoscroll.html)
* [Autoscroll in quirks mode](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/autoscroll-quirks.htm)
* [Checkboxes with a hidden input](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/eds-checkbox.html)
* [CSP blocks inline styles](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/csp_style.html)
* [Duplicate links](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/duplicate_links.html)
* [Headings inside links](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/heading_links.html)
* [IFRAME](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/iframe_content.htm)
  * [Inner IFRAME](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/iframe_iframe_content.htm)
* [IFrame issue49](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/iframe_issue49.htm)
* [Issue 308](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/issue308.htm)
* [Overlapped range](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/overlapped_range.html)
* [Page controls next to links](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/page_controls.html)
* [Regression checks](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/regressions.html)
* [Test links](https://html-preview.github.io/?url=https://raw.githubusercontent.com/cpriest/SnapLinksPlus/master/test/test_links.html)

## Comparison with Linkclump

### Overview & Capabilities

| General Feature | Snap Links Plus | Linkclump |
| --- | --- | --- |
| **License** | [MIT License](https://github.com/cpriest/SnapLinksPlus/blob/master/LICENSE) | [MIT License](https://github.com/CypherNaught-0x/linkclump/blob/master/LICENSE.md) |
| **Default Trigger** | Right-click + Drag | `Z` + Left-click + Drag |
| **Lasso Links** | Yes | Yes |
| **Lasso Checkboxes & Radio Buttons** | **Yes** | No |

### Supported Actions

| Action | Snap Links Plus | Linkclump |
| --- | --- | --- |
| **Open links in new tabs** | Yes (default) | Yes (default) |
| **Open Links in a New Window** | Yes | Yes |
| **Open each Link in its own Window** | Yes | No |
| **Copy URLs to clipboard** | Yes | Yes |
| **Bookmark selected links** | Yes | Yes |


## Contributors Needed

I'm happy to review [pull requests](https://github.com/cpriest/SnapLinksPlus/pulls), but I can't spend much time on the project; any help you can provide would be greatly appreciated. I'm also willing to help you set up your local development environment if needed.

I'm looking for people to help triage [new issues](https://github.com/cpriest/SnapLinksPlus/issues?q=is%3Aissue+is%3Aopen+sort%3Aupdated-desc), [label](https://github.com/cpriest/SnapLinksPlus/labels) them, answer feature-related ones, and confirm bug reports. It would be a **huge help** to the project. I had time recently to work on the project and found myself spending time going through tickets instead.

If you're interested, please reach out by [opening a ticket](https://github.com/cpriest/SnapLinksPlus/issues/new).

Thanks!

### Local files (file:// pages)
Firefox does not let add-ons run on local files until you allow it for each add-on. To use Snap Links on `file://` pages:

1. Open `about:addons` and select **Snap Links**.
2. Open the **Permissions** tab.
3. Turn on **Access local files on your computer**.
4. Reload any local page that is already open.

### GNU/Linux and macOS
On Linux and macOS, Firefox opens the context menu when you press the right mouse button, not when you release it. This stopped right-button drags ([#400](https://github.com/cpriest/SnapLinksPlus/issues/400)).

Snap Links now fixes this itself. While the right mouse button starts a selection, Snap Links tells Firefox to open the context menu when you release the button. A right-click without a drag still shows the context menu. This applies to every right-click in Firefox, not only to drags. If you change Snap Links to another mouse button, or disable or remove Snap Links, Firefox goes back to its normal behavior.

If the context menu still opens when you start a drag, another add-on or a policy may control this Firefox setting. Then set `ui.context_menus.after_mouseup` to `true` in `about:config`.
