# Solvane frontend

Direction chosen by the project owner on 8 December 2026: a pro trading screen in a warm, dark
sunrise palette, richer rather than plain.

- Trade screen: price lines on the left, SOL chart with the winning side shaded, order panel on
  the right. On phones: price lines, order panel, chart.
- Colours: tokens in `src/styles.css`. Amber to coral is the primary action, cyan is Yes, rose is
  No. Yes and No are always also labelled in words.
- Type: Sora for headings and figures, Manrope for text.
- Stack: React, Tailwind, Radix primitives, Motion. Dark theme only.

An earlier Astryx table-first design is kept on the `redesign-frontend` branch for reference.
