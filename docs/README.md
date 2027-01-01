<style>
.markdown-section header {
	padding-bottom: 5px;
	margin-top:     0 !important;
}

.markdown-section header > h1 {
	margin: 0px !important;
}
.markdown-section header > h1 > a {
	font-family:     'Chivo', 'Helvetica Neue', Helvetica, Arial, serif;
	font-size:       48px;
	font-weight:     900;
	color:           #303030;
	letter-spacing:  -3px;
	vertical-align:  middle;
	text-decoration: none;
}
.markdown-section header > h1 img {
	margin-right:   5px;
	vertical-align: sub;
}

.markdown-section header > h2, header > h2 a {
	margin:         0px !important;
	padding:        0px !important;
	font-size:      24px;
	font-weight:    normal;
	line-height:    1.3;
	color:          #808080;
	letter-spacing: -1px;
}
</style>


<div style="visibility: hidden; height: 0px; width: 0px; position:  absolute; top: -150px;">

# About

</div>

<section id="downloads">
    <a href="https://addons.mozilla.org/en-US/firefox/addon/snaplinksplus/" id="install-firefox" class="button"><span>Add To Firefox</span></a>
    <a href="https://chrome.google.com/webstore/detail/snap-links/ikglmligndmabebhnicldebpekldnabm" id="install-chrome" class="button"><span>Add To Chrome</span></a>
    <a href="https://microsoftedge.microsoft.com/addons/detail/snap-links/inhjdnhkeabjdjpibdgpjegnmgdamgho" id="install-edge" class="button"><span>Add To Edge</span></a>
    <!--<a href="https://github.com/cpriest/SnapLinksPlus" id="view-on-github" class="button"><span>View on GitHub</span></a>-->
</section>

<header>
    <h1><a href="/SnapLinksPlus/"><img alt="Snap Links 3" height="48px" width="48px" src="images/SnapLinksLogo.png"></a><a href="/SnapLinksPlus/">Snap Links</a></h1>
    <h2>Snap Links is a Browser Addon that lets you lasso links, checkboxes and other elements and do things with them.</h2>
</header>

* Open links in New Tabs, a New Window, or each in its own Window
* Copy links to the clipboard, as URLs, titles, Markdown or HTML
* Bookmark links in a new folder
* Check/Uncheck checkboxes
* Select radio items
* Click buttons and other clickable elements

Other actions in the not too distant future planned (from v3)

* Download All

# Issues

When reporting a new issue, please ensure that the issue or feature request has not already been reported.

* [Open Enhancements][Issues-Enh]
* [Open Bug Reports][Issues-Bugs]
* [All Open Issues][Issues-Open]


# Contributing

There are many ways to contribute to Snap Links _other than coding_.
* Answer questions in tickets, help other users
* Help Triage New Bugs / Reports
* Improve/Update Documentation

**Of course, help with development is always welcome.**

Please see the [Contributing][>>Contributing] document for more information.

# Getting Help

* There is a quick [tutorial page][>>Tutorial] with basic information on how to use Snap Links.
* We have a chat channel available on [Gitter][Gitter-Lobby] where you can reach someone and ask for help.
<br>**Usage, features, help with programming** we do our best to answer anything we can.

&nbsp;


# History

## Background on Snap Links 3

Snap Links Plus is being re-written from the ground up to be a [Web Extension](https://developer.mozilla.org/en-US/Add-ons/WebExtensions).

This means some legacy features may no longer exist while other new features are written.

The reasons behind this are simple, [electrolysis](https://wiki.mozilla.org/Electrolysis) is here, [XUL/XPCOM are on the way out and chrome style plugins are the new standard](https://blog.mozilla.org/addons/2015/08/21/the-future-of-developing-firefox-add-ons/), which also happens to be both restartless and compatible with chrome, opera and other browsers.

## Snap Links v3 Features

Snap Links Plus is a Firefox addon that lets you draw a lasso around links, checkboxes and other on-screen elements. Links can be handled with the following actions:

* Open in New Tabs (default)
* Open as the Tabs of a New Window
* Open each in its own Window
* Copy to Clipboard
* Bookmark in a New Folder

[Gitter-Lobby]: https://gitter.im/SnapLinks/Lobby
[Issues-Open]: https://github.com/cpriest/SnapLinksPlus/issues?q=is%3Aissue+is%3Aopen+sort%3Acomments-desc
[Issues-Bugs]: https://github.com/cpriest/SnapLinksPlus/issues?q=is%3Aissue+is%3Aopen+label%3Abug+sort%3Acomments-desc
[Issues-Enh]: https://github.com/cpriest/SnapLinksPlus/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement+sort%3Areactions-%2B1-desc
[>>Tutorial]: Tutorial.md
[>>Contributing]: Contributing.md
