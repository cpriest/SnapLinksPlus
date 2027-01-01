<style>
    DIV.tutorial-inputs LABEL { padding-right: 15px; }
    DIV.tutorial-inputs INPUT { vertical-align: -2px; }
</style>

# Introduction

Thank you for giving SnapLinks v3 a try, it is currently under semi-active development (a re-write of v2). Here is a quick tutorial to get you started:

?> Snap Links lets you _"lasso" elements on a page_ and do things with them. By default, this is handled by **holding down the right mouse button and dragging a selection rectangle** around elements.<br>
<br>
It works with [links](#), image links, <input type="checkbox"> checkboxes, <input type="radio"> radio buttons, even JavaScript based links
and other "clickable" elements.

# Give it a Try

1.  Hold down the right mouse button and drag a selection around the links below.

2.  When they are highlighted, let go of the right mouse button **(then switch back to this tab)**.

    Notice how the links opened up in one or two new tabs and the first tab was switched to.

## Links

[Google](http://www.google.com), [Wikipedia](http://wikipedia.com)

  * To **open** both links in new tabs, drag a selection around the links.
  * To **copy** both links to the clipboard, drag a selection around the links, hold down the `control` key and release the mouse button.

## Checkboxes

<div class="tutorial-inputs">
    <span><label><input type="checkbox"/>Sample Checkbox 2</label></span>
    <span><label><input type="checkbox"/>Sample Checkbox 3</label></span>
    <span><label><input type="checkbox"/>Sample Checkbox 1</label></span>
</div>

?> SnapLinks will check or uncheck all checkboxes, determined by "opposite majority." So if the majority of the elements highlighted are already checked, then the checkboxes will be unchecked.

## Radio Buttons

<div class="tutorial-inputs">
    <span><label><input type="radio" name="sample" checked/>Sample Radio 1</label></span>
    <span><label><input type="radio" name="sample"/>Sample Radio 2</label></span>
    <span><label><input type="radio" name="sample"/>Sample Radio 3</label></span>
</div>


?> SnapLinks will select the highest document-order radio button highlighted.

# Turning it Off and On

Click the Snap Links button in the toolbar to turn it off, and again to turn it on. While it is off, the button shows "off". Firefox, Chrome and Edge keep the button in the extensions menu (the puzzle piece) until you pin it to the toolbar.

To use a keyboard shortcut instead, choose one with **Change shortcut** on the options page.

# Behaviors
## Greatest of Types
!> You can highlight multiple types of elements at the same time but SnapLinks will only act upon one group at a time. It will act upon the group with greatest number of elements.<br>
Buttons and other clickable elements are used only when the selection holds no links, checkboxes or radio buttons.<br>
Buttons of the page itself (menus, Like, Save) and links that show only an icon next to links that show text are left out.<br>
To get the rules of 3.2.1 and earlier, turn on "Use legacy element targeting rules" in the Advanced options.


## Greatest Font Size
!> When highlighting a number of elements, if there is a font-size difference, SnapLinks will work with elements
with the greatest font size and filter out the rest.<br>
<br>
This can be over-ridden by holding down alt while dragging
or disabling in options.<br>
<br>
To act on another group instead, press X while dragging: the selection switches to the next group, the smaller links, then the
buttons, checkboxes or radio buttons, and back to the first. A group is the links of one font size, the buttons of one font size,
the checkboxes, or the radio buttons. When a selection holds more than one group, the counter shows it,
eg: 6 of 13 Links (group 1/2), and the group X selects next is marked with a dashed magenta line.<br>
<br>
To act on several groups of links and buttons, press Z to add the current group, then switch to another with X: the selection acts
on both, eg: the titles and their authors. Press Z again to take a group out. Checkboxes and radio buttons are not combined with
other groups. The counter shows how many groups are added, eg: 13 Links (group 2/2, 1 added).<br>
<br>
Both keys can be changed to any letter, digit or sign in the Advanced options: click the key, then press the new one. Backspace turns
it off.

<a href="http://www.google.com">Google</a>, <a style="font-weight: bold;" href="http://wikipedia.com">Wikipedia</a>
