---
layout: project
title: "Particle Physics"
description: "I once helped build particle detectors"
importance: 10
group: earlier
image: particle_physics
lead_alt: "Computer drawing of a detector chamber on a black background: four copper-colored columns around a teal light sensor, two gray wire grids and a thin horizontal wire."
lead_caption: "My computer model of the small test detector in London. The light sensor (teal) looks down through two wire grids, and the faint dashed line below them is the wire being tested."
header:
  teaser: /assets/img/projects/particle_physics.jpg
facts:
  year: "2015–2016"
  data: "Real data from a small xenon detector, plus simulations of detectors"
people:
  - {role: "Wire study led by", name: "Alfredo Tomás (Imperial College London)"}
  - {role: "Supervised by", name: "Henrique Araújo (Imperial College London), Lindley Winslow (MIT)"}
  - {role: "With", name: "A. J. Bailey, E. Chen, B. López Paredes, T. J. Sumner"}
  - {role: "Supported by", name: "EPSRC Summer Vacation Bursary (2015)"}
papers:
  - title: "Study and mitigation of spurious electron emission from cathodic wires in noble liquid time projection chambers"
    authors: "A. Tomás, H. M. Araújo, A. J. Bailey, A. Bayer, E. Chen, B. López Paredes, T. J. Sumner"
    year: "2018"
    url: https://arxiv.org/abs/1801.07231
---

It all began on the London Underground in 2015, when I saw one of my professors, [Henrique Araújo](https://profiles.imperial.ac.uk/h.araujo), on the train. We spoke about his research on dark matter, and he offered me a place in his group for the summer.

## Stray electrons in the search for dark matter

Dark matter is thought to make up about 85% of the matter in the Universe, yet nobody has detected it directly. Henrique's group was helping to develop LUX-ZEPLIN (LZ), a detector that waits for dark matter particles to bump into liquid xenon and produce tiny signals of light and electrons. The trouble is that the thin metal wires that set up the detector's electric field can emit electrons of their own, and these get in the way of the search.

My job was to simulate a small test detector built to study this problem, to understand its electric field and how well it catches light. I used Geant4, a toolkit that is also used to simulate experiments at CERN. The study itself, led by Alfredo Tomás, was a lab experiment. Over three years the team tested 18 wire samples, slowly raising the voltage and counting stray electrons. They found that [cleaning steel wires in nitric acid cuts the stray electrons at least tenfold](https://arxiv.org/abs/1801.07231). Only two acid-cleaned samples were tested, though, and detectors like LZ use wires thousands of times longer.

LZ is now running nearly a mile underground in South Dakota. In September 2026 the team reported [one intriguing event that is hard to explain](https://www.physics.ox.ac.uk/news/intriguing-result-dark-matter-search). They are not claiming to have seen dark matter, and they need more data to find out.

{% include fig.html image="particle_lab" caption="In the lab." alt="Two people in white lab coats and hair nets talk beside a large steel vacuum chamber; a third works at a bench on the right" %}

## Two kinds of light at MIT

The next summer I worked at MIT with [Professor Lindley Winslow](https://physics.mit.edu/faculty/lindley-winslow/) on NuDot, a prototype detector for neutrinoless double beta decay. In this hypothetical decay, two neutrons turn into two protons and two electrons without releasing any neutrinos. Seeing it would mean that neutrinos are their own antiparticles.

The electrons can be caught with a scintillator, here a liquid that glows when charged particles pass through it. The glow spreads in all directions, so it doesn't tell you where the electrons were going. But all is not lost! A particle that outruns light in the liquid also gives off Cherenkov radiation, which does carry the direction. (Einstein need not worry: light slows down in a liquid, and only its speed in empty space is off limits.) The plan was to add quantum dots, tiny crystals that control the color of the glow, to help tell the two kinds of light apart.

I simulated what goes on inside the detector, to work out what we should expect to see and which setup would work best. Then we brought my simulations to life by setting up multiple thousands of dollars' worth of photomultiplier tubes, which are very sensitive light detectors.

After my time there, the team showed in a small test detector that [the two kinds of light can be told apart by when they arrive](https://arxiv.org/abs/1811.11144). That test used a plain liquid, without quantum dots. NuDot itself was first built at MIT, and by 2023 it was [moving to a laboratory at Duke University](https://our.unc.edu/wp-content/uploads/sites/1148/2023/04/Celebration_Poster_PDF.pdf).

{% include fig.html image="particle_irop" caption="Talking at the International Research Opportunities Programme (IROP) tea." alt="Adrian speaking at a lectern marked Imperial College London, with three other people beside him, smiling" %}
