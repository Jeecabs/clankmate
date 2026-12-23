# Clankmate Display

A single bold weight (700) for headlines at 48 to 200 px. Use normal tracking and kerning to reproduce the wordmark. Start at 0.95 line height for short headlines. Allow more space if tall accents sit under descenders.

## Rebuild

From the repository root, run

```sh
uv run --with fonttools --with brotli --with numpy --with pillow python assets/brand/type/build.py
```

This writes the desktop [TrueType font](ClankmateDisplay.ttf) and the [webfont](../../../site/fonts/clankmate-display.woff2). The [specimen](proof.png) was set in Chromium.

## Drawing

The builder reads the nine positions in [the wordmark](../electric/wordmark.svg) directly. Each drawing unit becomes ten units on a 1,000-unit em. Capitals stand 76 drawing units high, lower case 56, with 15-unit stems and 18-unit descenders.

The companion letters use the same clipped corners, smaller counter cuts and notched joins. Accents reuse components, with narrower cuts over i and j. Figures share a 640-unit advance. Sidebearings set the rhythm and OpenType kerning brings open pairs closer.
