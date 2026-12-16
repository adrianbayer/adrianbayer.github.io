---
layout: project
title: "FastPM: Fast Pretrained Model for Cosmological SBI"
description: "A neural network that first trains on thousands of quick, rough simulations of the Universe needs far fewer of the slow, expensive, detailed ones."
importance: 4
recent: true
banner: cib
image: fast_pretrained_model
lead: fast_pretrained_model_fig
plate: true
lead_wide: true
lead_alt: "Three line plots of inference error against the number of high-fidelity simulations. In each, the three colored curves for pretrained networks drop below the dotted target line much sooner than the black curve for training from scratch."
lead_caption: "Lower is better. With pretraining (colors), the network reaches our target accuracy (dotted line) with far fewer detailed simulations than without it (<span class=\"in-dark\">white</span><span class=\"in-light\">black</span>). Left: detailed simulations with gravity only. Middle and right: simulations that include gas, using the dark matter alone or all the matter. Figure 2 of [Yamamoto and Bayer (2026)](https://arxiv.org/abs/2610.33955)."
header:
  teaser: /assets/img/projects/fast_pretrained_model.jpg
year: "2025–2026"
with: "Masaya Yamamoto, Veena Krishnaraj, Leander Thiele, Christian Kragh Jespersen, Peter Melchior and Naoya Takeishi"
papers:
  - title: "FastPM: Fast Pretrained Model for Cosmological Simulation-Based Inference"
    authors: "Masaya Yamamoto, Adrian E. Bayer"
    year: "2026"
    url: https://arxiv.org/abs/2610.33955
  - title: "Transfer Learning Beyond the Standard Model"
    authors: "Veena Krishnaraj, Adrian E. Bayer, Christian Kragh Jespersen, Peter Melchior"
    year: "2025"
    url: https://arxiv.org/abs/2510.19168
  - title: "Simulation-Efficient Cosmological Inference with Multi-Fidelity SBI"
    authors: "Leander Thiele, Adrian E. Bayer, Naoya Takeishi"
    year: "2025"
    url: https://arxiv.org/abs/2507.00514
---

Detailed simulations of the Universe are slow and expensive, so we let a neural network warm up on quick, rough ones first. In work led by Masaya Yamamoto at Princeton, we found that [a pretrained network can get by with only 5 to 15% of the detailed simulations](https://arxiv.org/abs/2610.33955) and still reach the same accuracy. I think of it as reading the introductory textbook before the difficult one.

## One detailed simulation can cost as much as 3,000 rough ones

We teach networks to measure the Universe by showing them simulated universes where we already know the answers, an approach called simulation-based inference (SBI). The most detailed ones follow gravity, gas, and the energy that stars and black holes pump into that gas. Each takes about 3,000 hours on a single processor core. The rough ones follow gravity alone, and the quickest take about one hour. They come from a simulation code called FastPM, which shares its initials with the Fast Pretrained Model.

## First the rough version, then the careful one

We trained the network on 2,000 to 10,000 rough simulations, a step called pretraining. Then we fine-tuned it, which means continuing the training on a small set of detailed ones. Its task was to measure how much matter the Universe contains and how strongly that matter clumps.

Even the cheapest version paid off. Its 2,000 rough simulations together cost less than one of the most detailed ones. With that head start, the network needed 10 to 20% of the detailed simulations, and the computing time for all the training simulations fell by a factor of about 5 to 9. With 10,000 rough simulations, it needed only 5 to 15%. The savings hold even when the detailed simulations include gas, which the rough ones know nothing about.

A related method, led by Leander Thiele at the University of Tokyo, [learns from cheap and expensive simulations at the same time](https://arxiv.org/abs/2507.00514). It improves on plain fine-tuning, especially when expensive simulations are scarce.

## Beyond the standard model

In an earlier study led by Veena Krishnaraj, then a Princeton undergraduate, we pretrained networks on the standard model of cosmology, the usual description of the Universe, and then taught them about possible new physics. This [cut the number of new simulations needed by up to about a factor of ten](https://arxiv.org/abs/2510.19168). It also showed us when a network has to unlearn what it knows before it can recognize something new, a story covered by [Gizmodo](https://gizmodo.com/ai-learned-how-the-universe-works-and-that-created-an-unexpected-problem-for-physicists-2000770643) and [Phys.org](https://phys.org/news/2026-06-physics-ai-unlearn.html).

## Toward a foundation model for cosmology

Next, we would like to try the idea on full maps of matter, and to see whether one pretrained network can be adapted to many different surveys. That would be a step toward a foundation model for cosmology: train once on fast simulations, then adapt to each new question.
