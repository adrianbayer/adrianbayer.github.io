---
layout: project
title: "Fast Pretrained Model"
description: "A neural network that first trains on thousands of quick, rough simulations of the Universe needs far fewer of the slow, detailed ones."
importance: 5
image: fast_pretrained_model
image_ext: svg
lead_alt: "Drawing of 100 small squares, of which 5 are solid, 10 are lighter and 85 are left blank."
lead_caption: "What 5 to 15% looks like. For every 100 detailed simulations a network needs when it trains on them alone, a pretrained network needs 5 (solid) to 15 (solid plus lighter), depending on the task."
header:
  teaser: /assets/img/site/share.jpg
facts:
  year: "2025–2026"
  data: "Simulations only: quick ones with gravity alone, and detailed ones with and without gas"
people:
  - {role: "Led by", name: "Masaya Yamamoto (Princeton University)"}
  - {role: "Study of new physics led by", name: "Veena Krishnaraj (Princeton University), with Christian Kragh Jespersen and Peter Melchior"}
  - {role: "Method for mixing simulations led by", name: "Leander Thiele (Kavli IPMU, The University of Tokyo), with Naoya Takeishi"}
  - {role: "Supported by", name: "National Science Foundation, through IAIFI, and the Simons Foundation"}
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

A neural network that first studies quick, rough simulations of the Universe needs far fewer of the slow, detailed ones. In work led by Masaya Yamamoto at Princeton, we found that [a pretrained network can get by with only 5 to 15% of the detailed simulations](https://arxiv.org/abs/2610.33955) and still reach the same accuracy. I think of it as reading the introductory textbook before the difficult one.

## One detailed simulation can cost as much as 3,000 rough ones

We teach networks to measure the Universe by showing them simulated universes where we already know the answers. The most detailed ones follow gravity, gas, and the energy that stars and black holes pump into that gas. Each takes about 3,000 hours on a single processor core. The rough ones follow gravity alone, and the quickest take about one hour. They come from a simulation code called FastPM, which shares its initials with the Fast Pretrained Model.

## First the rough version, then the careful one

We trained the network on 2,000 to 10,000 rough simulations, a step called pretraining. Then we fine-tuned it, which means continuing the training on a small set of detailed ones. Its task was to measure how much matter the Universe contains and how strongly that matter clumps.

Even the cheapest version paid off. Its 2,000 rough simulations together cost less than one of the most detailed ones. With that head start, the network needed 10 to 20% of the detailed simulations, and the computing time for all the training simulations fell by a factor of about 5 to 9. With 10,000 rough simulations, it needed only 5 to 15%. The gain was largest when the detailed simulations also followed gravity alone, and smallest where gas mattered most, because the rough simulations contain no gas.

A related method, led by Leander Thiele at the University of Tokyo, [learns from cheap and expensive simulations at the same time](https://arxiv.org/abs/2507.00514). It did moderately better than plain fine-tuning, mostly when expensive simulations were scarce.

## Where the savings stop

So far we have tested the Fast Pretrained Model only on simulations, with one model of how gas behaves. The network saw one standard summary of each simulated universe, the power spectrum, which says how strongly matter clumps on each scale. The 5 to 15% refers to one target accuracy that we chose, and it leaves out 100 detailed simulations that we used to tune the networks.

Given about 400 detailed simulations or more, a network trained from scratch catches up with the ones pretrained on the roughest simulations. Pretraining on more accurate gravity simulations kept an advantage, but those cost more to run. We would like to try the idea next on full maps of matter, and to see whether one pretrained network can be adapted to many different surveys.

## A head start can also get in the way

Some introductory lessons have to be unlearned. In an earlier study led by Veena Krishnaraj, then a Princeton undergraduate, we pretrained networks on the standard model of cosmology, the usual description of the Universe, and then taught them about possible new physics. This often saved simulations too, by up to about ten times. But the mass of tiny particles called neutrinos and the clumpiness of matter leave similar marks on the Universe, and in one test [pretraining made the network worse at measuring both](https://arxiv.org/abs/2510.19168). [Gizmodo](https://gizmodo.com/ai-learned-how-the-universe-works-and-that-created-an-unexpected-problem-for-physicists-2000770643) and [Phys.org](https://phys.org/news/2026-06-physics-ai-unlearn.html) covered that story. In the Fast Pretrained Model, gas could cause a similar mix-up with clumpiness, but we did not see one.
