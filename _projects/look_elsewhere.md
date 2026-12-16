---
layout: project
title: "Look Elsewhere"
description: "If you look hard enough you can find evidence for anything..."
importance: 8
banner: cmb
image: look_elsewhere
image_ext: svg
lead_alt: "Drawing of two eyes glancing to the right at a jagged, noisy line in which one peak, shown in orange, is much taller than the rest."
lead_caption: "A drawing of the problem: a long line of noise with one tall peak. It could be a signal, or we may just have looked in a lot of places."
header:
  teaser: /assets/img/projects/look_elsewhere_fig.jpg
year: "2020–2024"
with: "Jakob Robnik, Maria Charisi, Zoltán Haiman, Allison Lin and others"
papers:
  - title: "The look-elsewhere effect from a unified Bayesian and frequentist perspective"
    authors: "Adrian E. Bayer, Uroš Seljak"
    year: "2020"
    url: https://arxiv.org/abs/2007.13821
  - title: "Self-Calibrating the Look-Elsewhere Effect: Fast Evaluation of the Statistical Significance Using Peak Heights"
    authors: "Adrian E. Bayer, Uroš Seljak, Jakob Robnik"
    year: "2021"
    url: https://arxiv.org/abs/2108.06333
  - title: "Periodicity significance testing with null-signal templates: reassessment of PTF's SMBH binary candidates"
    authors: "Jakob Robnik, Adrian E. Bayer, Maria Charisi, Zoltán Haiman, Allison Lin, Uroš Seljak"
    year: "2024"
    url: https://arxiv.org/abs/2407.17565
---

Search in enough places and pure chance will hand you something that looks like a discovery. This is called the look-elsewhere effect. Anyone hunting for a faint signal in noisy data has to correct for it, or risk announcing things that aren't there.

## From the Higgs boson to hidden prophecies

The effect appears whenever you search without knowing where to look. Physicists hunting for the Higgs boson scanned a large range of masses, because nobody knew its true mass. Astronomers looking for planets around other stars don't know when or how often a planet will cross in front of its star. It even matters in theology, when people look for hidden prophecies in religious texts. With enough text, you will find some.

The brute-force fix is to simulate the experiment over and over with no signal in it, and count how often chance does just as well. The usual standard for a discovery in physics is "5 sigma", a result that chance alone would produce about once in several million tries. Checking that by brute force takes more than ten million simulations.

## Two faster ways to correct for luck

During my PhD, we worked out [how to correct for the effect using the data alone](https://arxiv.org/abs/2007.13821). Our approach is Bayesian, which here means averaging over every place the signal could have been. In practice, you measure the width of each peak in the data as well as its height. The narrower the peak compared with the range you searched, the more separate places you have effectively looked, and the bigger the penalty.

We tested this on simulations and on real data from the Planck satellite, which mapped the oldest light in the Universe. One peak, a possible trace of the Universe's first moments, looked like a 4 sigma signal. After the correction it was 1.3 sigma, which chance produces about one time in five. When we repeated the search on a later release of Planck data, we found no evidence for such a signal.

Then, with Jakob Robnik, we found [a quicker method that uses only the heights of the peaks](https://arxiv.org/abs/2108.06333). Most peaks are noise, so the runners-up tell you how tall a noise peak can get. If the winner barely beats them, don't get excited. This costs almost no extra computing, and it worked well in simulated searches for planets around a star like Kepler-90, which NASA's Kepler telescope watched for about four years. It is approximate, though, and assumes the smaller peaks really are noise.

{% capture cap %}Left: a search for a repeating pattern in data from the Planck satellite. Every peak is a possible signal, and the tallest one looks like a 4 sigma detection. Right: our quicker method uses the heights of the other peaks to correct for having looked in so many places, which brings it down to 1.3 sigma. Figure 8 of [Bayer et al. (2021)](https://arxiv.org/abs/2108.06333).{% endcapture %}
{% include fig.html image="look_elsewhere_fig" plate=true caption=cap alt="Left, a plot with dozens of narrow pink peaks, one a little taller than the rest. Right, a line plot in which the corrected significance settles close to the true value as more peaks are used." %}

## Thirty-three possible black hole pairs, reconsidered

Two giant black holes orbiting each other could make a quasar, the brilliant center of a distant galaxy, brighten and fade like clockwork. An earlier study of about 35,000 quasars, using real data from the Palomar Transient Factory, had picked out 33 candidates. Jakob, a graduate student I co-supervised, led [a second look at them](https://arxiv.org/abs/2407.17565), joined by Maria Charisi, who led the earlier study.

The trick was to search the same data for a deliberately irregular rhythm, so that anything it found had to be a false alarm. In our most sensitive test, the irregular rhythm scored even higher than the regular one. None of the 33 candidates is statistically significant, and they are likely false alarms.

## Mistakes nobody thought to check for

Chance is one way to be fooled. Another is an error in the data that nobody thought to check for. That is the subject of my more recent work with David Spergel on [ensemble null tests](/projects/ensemble_null_tests/).
