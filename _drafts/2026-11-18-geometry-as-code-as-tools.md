---
title: Geometry as Code as Tools
layout: article
tags: SDF UGF Differentiable AI/ML GCL
---

<!-- TODO(Blake): same-day order with the omega-core post. Both are dated 2026-11-18, so Jekyll breaks the tie by slug; add a `date:` with a time to choose which sits on top. -->

<!-- TODO(Blake): contributor line, as on the last post. -->

## Executive summary

<!-- TODO(Blake): rewrite for this post alone. This is the old combined summary, unchanged; the third bullet is about the announcement. -->

* AI can now draw exceptionally detailed product assemblies, but challenges remain in LLMs ability to reaason about CAD data.
* When geometry is code, an AI's tools can do more than measure a model. They can prove things about it: for every point in space, every value of a parameter, and every instant of a motion.
* [omega-core](https://github.com/Gradient-Control-Laboratories/omega-core), the open source heart of [Gradient Control Laboratories](https://www.gradientcontrol.com)' Omega, now ships those tools, and we're bringing them to [text-to-cad](https://github.com/earthtojake/text-to-cad).

<!-- TODO(Blake): link to the companion post: /2026/11/18/omega-core.html -->

<div style="display: flex; gap: 1.5em; align-items: stretch;">
  <img src="/assets/blog/Geometry-as-Code-as-Tools/compressor-motion-parked.png" style="flex: 1; min-width: 0; object-fit: cover; display: block;">
  <img src="/assets/blog/Geometry-as-Code-as-Tools/compressor-motion-strike.png" style="flex: 1; min-width: 0; object-fit: cover; display: block;">
</div>

*Parked at time zero, all clear (left). A third of a second later, the rod finds the lip of the liner (right), and the overlap lights up inside the glass. The counterexample comes with a place and a time, like a calendar invite.*

<!-- TODO(Blake): seam. This pair and its caption moved here from "Does it clear the whole way round?" to be the hero. The caption assumes the reader already knows the compressor. -->

<!--more-->

## What the robots taught us

<!-- TODO(Blake): seam. This is now the opener; "these tools" in the first sentence hasn't been introduced yet. -->

We spent months running these tools in front of frontier models, on our own benchmark of geometric puzzles and on live projects. The models taught us a few things we didn't expect.

**They verify. They don't explore.** We imagined the AI poking around the geometry like a curious intern with calipers. It doesn't. It decides, and then it checks what it decided, and the lazier ones skip the check. I'll let you draw your own conclusions about the training data.

**Hand them a frame.** Models choose coordinate frames well and construct them badly. Every hard failure in our early runs was the same failure, a hand-rolled rotation matrix, and every decisive fix was the same fix: build the frame on the server and hand it over. Once we gave them the principal axes of an imported part, even mid-tier models oriented and placed it correctly.

**Code is legible. Integrals aren't.** This one's my favorite. Given a crate of badly packed parts written in GSL, models repaired the layout by reading the source, without touching a tool. Positions and topology are right there in the program text, which is about the best evidence for the last post's thesis I could ask for. What they can't read off the page is anything that needs integration: volume, inertia, wall thickness. So that's what we compute and hand over.

**The variance is the argument.** The same model that packs the crate perfectly on Monday will park a part flush against the wall on Tuesday. An approximate check waves that through. A proof doesn't. So now the server re-runs every claim against the program the model actually returned, and bounces it, counterexample attached, when the claims don't hold. The model cannot ship a design whose clearance doesn't verify.

**Before you blame the robot, calibrate the calipers.** A distance oracle that quietly clamped far from the surface. One NaN that poisoned an entire reply. Library docs that never made it into the prompt. Most of the time the model was wrong, it was wrong because our instruments had lied to it.

<!-- TODO(Blake): seam into "Everybody has tools". -->

## Everybody has tools

First, a concession. Giving an AI tools to query geometry is not a new idea, and it's not ours. Text-to-CAD became a crowded category this year, and the good ones all run the same loop: write the model, build it, squint at a render, fix it, repeat. Most of them do it on B-reps. [text-to-cad](https://www.texttocad.dev), the one we've been contributing to, will measure your part, tell you whether it can be machined or molded, and check your assembly for interference, all on exact B-rep geometry. It's very good.

Software got there first. This week the Claude Code team [wrote up how they verify](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/) a codebase that Claude mostly writes, and they put the stakes better than I can: "Verification loops are the building block that lets you delegate more work to Claude." Without one, you check everything yourself and babysit an agent or two. With one, you run hundreds.

So the pitch for geometry as code can't be "now with tools." Everybody's loop has a check in it. The interesting question is what the check can tell you.

Ask a geometry kernel whether two parts interfere, and it runs an algorithm: intersect these faces, classify those loops, maybe compute a volume from a tessellation. Usually it's right. Occasionally it says "no" for reasons of its own, which is the flakiness I griped about last time. Either way, you get an answer about this model, at these dimensions, in this pose. Change a dimension, and you get to wait and ask again.

## From answers to proofs

In Omega, a part is a function: negative inside the part, positive outside. Two parts `a` and `b` share a point only where both are negative, so they interfere exactly where `max(a, b)` dips below zero. "Do these parts collide?" becomes "is this function ever negative?"

That's a question about code, and we know how to interrogate code. Run the function on a point and you get a number. Run the same function on a whole box of space, using interval arithmetic, and you get bounds that hold for every point in the box at once. If the whole box comes back positive, nothing in it collides. If it comes back negative, you've found a collision. If it straddles zero, cut the box in half and ask again. Graphics researchers have used this trick on implicit surfaces since the early nineties.

Unlike CAD, where everything exists in 3D, nothing in this approach cares that the box has three dimensions. Make a parameter the fourth, and the proof covers every value of the parameter. Make time the fifth, and it covers every instant of a motion.

**A B-rep tool answers a question about a model. An implicit tool can answer a question about every model you might have meant.**

Once a model is created, an LLM can ask follow-up questions.  Omega is a static system, so variables hold their values.  It will hand you values and gradients, derivatives with respect to any parameter, bounding boxes, volumes, and the tightest spot in a gap. We can `certify` any expression, which **proves** that it is at least this big, everywhere in this region, for any parameter values.  It answers `proven`, or `disproven` with a box showing where the claim breaks, or an honest `indeterminate`.

Programmers have a cousin of this, the property test. In the Claude Code team's telling, "You start by writing a statement you think can't fail," and then a library generates "thousands of inputs that try to prove otherwise." `certify` is a property test that doesn't generate anything. It takes every input at once, and when the statement fails, it hands you the inputs that broke it.

A measurement is a number you'd report.  A proof is a claim you'd sign, not somethign we often see in engineering software.

## Let's break a compressor

Here's a single-cylinder air compressor in about 160 lines of code: a cast crankcase, a crank, a connecting rod, a piston in a finned barrel, a bolted head with an intake filter and an outlet, a flywheel, and a base. It has a 48 mm bore and a 64 mm stroke, and it stands about 300 mm tall. Let's ask it four questions engineers ask every day. All of the output below is real.

<!-- TODO(Blake): where each result comes from. Shipped omega-core answers the flywheel, the rod, both wrench maps, the fit's disproof and the derivative proofs. The two tight-fit proofs (the piston in its liner through the whole turn in 46 evaluations, and the anodized fit over three tolerances and the turn in 181) and the pin in one evaluation are real output of the clearance bound on omega-release branch blake/certify-clearance-field, which is uncommitted, off by default, and not in omega-core; on omega-core 0.1.3 those come back `indeterminate` (600,000 and 1.8 million evaluations). omega-release's standard library is older than the compressor's materials and fasteners, so I ran those two on the same document cut off after the liner: the dimensions, the motion, the piston, the rod, the crank and the liner, character for character. "Every tool in this post" in the install section is true only once the bound is ported. -->
<!-- TODO(Blake): same-day pair. The omega-core post goes live the same day, saying `pip install omega-core` gets "every tool in this post". Land the port first, or add a disclaimer here. -->

### Does it clear?

Somebody wants a bigger pulley. On this machine the flywheel is the pulley, its radius is on a slider from 45 to 75 mm, and the top of the base sits 62 mm below the crank. You can see where this is going, but let's pretend we can't.

{% include extensions/omega.html id='flywheel' viewer='/assets/blog/Geometry-as-Code-as-Tools/viewer' file='compressor_flywheel.gsl' poster='/assets/blog/Geometry-as-Code-as-Tools/compressor-flywheel.png' alt='An air compressor with its flywheel and base drawn in glass' %}

*The compressor, turned so the flywheel faces you. The flywheel and the base are drawn in glass, so that when they collide, you can see it. Drag `flywheelRadius`.*

As drawn, `certify` proves the rim stays at least 2 mm off the base, and at least 1 mm off the crankcase beside it. Fine. Any interference checker could have told us that, give or take the "at least."

Now ask the question no interference checker will take. Does it clear for every value of the slider?

```json
{"op": "certify", "expr": "max(flywheel, base)", "threshold": 0,
 "region": [-100, -60, -150, 100, 100, 150], "overSliders": true}

{"verdict": "disproven",
 "counterParams": {"flywheelRadius": [71.25, 75]},
 "counterBox": [-12.5, 77.5, -142.97, -9.38, 80, -140.63]}
```

No. And it says for whom, and where: every flywheel with a radius between 71.25 and 75 is inside the base, in a little box under the rim. It didn't try a few slider values and get lucky. It's reporting a whole range of designs and a region of space where the claim fails.

![The flywheel's rim glowing red where it passes through the base](/assets/blog/Geometry-as-Code-as-Tools/compressor-flywheel-clash.png){: style="width: 80%; display: block; margin-left: auto; margin-right: auto"}

*The counterexample. In a field, the interference is just another shape, `max(flywheel, base)`, lit up here and puffed out a hair so you can see it. No healing required.*

Cap the slider at 60, ask again, and the answer is `proven`: every flywheel in the family clears the base by a millimeter. Each of those answers took about a quarter of a second.

### Does it still fit after anodizing?

A while back I [wrote about](/2025/01/20/agentic-engineering.html) detailing a family of brackets for a local CNC shop, who then asked me for tolerances, and my dread of their sarcasm over a tenth of a thou. Tolerances are where a design's confidence goes to die. Finishes are worse, because the finish usually lives in a note on the drawing, and the note has never met the geometry.

In Omega, materials are part of the program. A hard anodize is a function that takes a base metal and a thickness in micrometers. Since that thickness is a number in the model, it can hold down two jobs: how the coat looks, and how far the surface moves. In a field, a coat that builds up is an offset, and as you may recall from last time, an offset is a subtraction.

Our compressor runs its piston in a hard-anodized aluminum liner, the way a lot of small oil-free compressors do:

```gsl
@range(23.990, 24.000) pistonRadius = 23.995;   // piston radius as machined (48.00 +0/-0.02 on the diameter)
@range(24.050, 24.070) boreMachined = 24.060;   // bore radius as machined, before the coat (48.10 +0.04/-0)
@range(0.025, 0.100) coat = 0.050;              // oxide thickness

buildup = 0.5;                                  // about half the oxide grows outward
grow = buildup * coat;
liner = linerMachined - grow;

coatMat, coatCol, coatHeight, coatSlope = coating.hardAnodized(machinedMat, machinedColor, coat * 1000);
```

{% include extensions/omega.html id='fit' viewer='/assets/blog/Geometry-as-Code-as-Tools/viewer' file='compressor_fit.gsl' poster='/assets/blog/Geometry-as-Code-as-Tools/compressor-fit.png' alt='The compressor cut open, its liner hard anodized' %}

*Cut open, with the liner in its anodize. All three tolerances are sliders.*

<div style="display: flex; gap: 1.5em; align-items: stretch;">
  <img src="/assets/blog/Geometry-as-Code-as-Tools/compressor-fit-25um.png" style="flex: 1; min-width: 0; object-fit: cover; display: block;">
  <img src="/assets/blog/Geometry-as-Code-as-Tools/compressor-fit-100um.png" style="flex: 1; min-width: 0; object-fit: cover; display: block;">
</div>

*The liner at 25 and 100 micrometers of hard anodize. One number darkens the oxide and closes the bore. The rendering and the fit can't disagree, because they read the same line of code.*

Three things vary here: the piston as machined, the bore as machined, and the coat. And the piston moves. A tolerance stackup asks whether the fit survives all of that at once. The traditional answers are a spreadsheet of worst-case corners or a Monte Carlo run and a prayer.

If that's your week, go look at [Metafold](https://www.metafold3d.com/)'s StackUp 3D. You bring a STEP assembly and a fit question, put tolerances on the surfaces, and it shows you where variation turns a gap into a clash, early enough to do something about it. They pitch it as "an AI-friendly approach to tolerance analysis that protects your need for engineering certainty," built on the promise that "the same study inputs produce the same results." I'd sign both halves of that.

<!-- TODO(Blake): the Metafold mention is built only from their public StackUp 3D page. Add how you know them, and anything about what's under the hood that they'd want said. -->

Here it's one question. Ask for 20 micrometers of running clearance over the full spec and the whole stroke, and the answer is `disproven`:

```json
{"counterParams": {"coat": [0.0953, 0.1], "pistonRadius": [23.995, 24], "boreMachined": [24.05, 24.055],
                   "time": [0.6001, 0.6006]}}
```

The thickest coat, a piston on the fat side, a bore on the tight side. Nobody told the tool that this fit is monotonic in its tolerances, or which corner to check. It found the corner because that's where the field goes wrong.

Tighten the coat spec to 25 to 50 micrometers, ask again, and the answer is `proven`: 20 micrometers of clearance for every piston, every bore, and every coat the spec allows, at every instant of the stroke.

The derivatives are there for the asking, too. `liner.d(coat)` comes back as -0.5: each micrometer of oxide moves each surface out by half a micrometer. For a fit this simple, you knew that. For a stack of ten parts with a draft angle in the middle, you'd rather ask.

### Does it clear the whole way round?

Now cut it open and turn the crank: once every four seconds, with the rod swinging and the piston running up the liner. In GSL, `time` is just another variable, so a moving part is a function like any other.

{% include extensions/omega.html id='motion' viewer='/assets/blog/Geometry-as-Code-as-Tools/viewer' file='compressor.gsl' poster='/assets/blog/Geometry-as-Code-as-Tools/compressor-motion.png' alt='The compressor cut open: crank, connecting rod, and a piston in a glass liner' %}

*Cut open, with the liner in glass. Press play.*

As drawn, the rod clears the lip of the liner by a millimeter through the entire cycle, `proven`. Not sixty frames of it. Every instant, including the ones between the frames. The piston gets the same treatment: it runs in a liner 30 micrometers bigger on the radius, and it's `proven` clear the whole way round too.

Now let's make the liner 10 mm longer, and check our work the way most of us check a mechanism, which is to look at it wherever it happens to be parked. At time zero: `proven`. All clear. Ship it?

```json
{"op": "certify", "defs": "linerBottom = 46.0;", "expr": "max(rod, liner)", "threshold": 0,
 "region": [-100, -60, -150, 100, 100, 150], "params": {"time": [0, 4]}}

{"verdict": "disproven",
 "counterParams": {"time": [0.34, 0.35]},
 "counterBox": [24.02, 0.63, -28.86, 24.12, 0.78, -28.71]}
```

<!-- TODO(Blake): seam. The parked/strike pair and its caption used to sit here; they're now the hero above the fold. -->

The same machinery certifies bolted joints. One `joint.bolted` call in GSL cuts the counterbore, the clearance hole, and the tapped hole from a single frame, so the fit is right by construction. What designs get wrong is the context: a grip that isn't the parts' grip, a thread with no wall around it, a screw that runs into a part nobody told the joint about. omega-core reads a document for its joints and writes each one's claims as ordinary `certify` questions.

### Can you get a wrench on it?

Everybody who has worked on a machine has a screw they still think about. The compressor's head is held down by four M6 cap screws, and it shares its top face with an intake filter and an outlet. Put a ratchet on a screw and swing the handle. Where does it fit?

{% include extensions/omega.html id='wrench' viewer='/assets/blog/Geometry-as-Code-as-Tools/viewer' file='compressor_wrench.gsl' poster='/assets/blog/Geometry-as-Code-as-Tools/compressor-wrench.png' alt='A ratchet on one of the compressor head screws' %}

*A ratchet on the front right screw. The filter and the outlet are glass here: swing the handle into one, and the overlap lights up.*

When I was a PTC application engineer selling Pro/E, I used to demo optimizing a part through FEA. The solver would nudge a parameter, regenerate the model, and compute a slope, and I had to [tell stories](/2024/04/12/differential-engineering.html) while it thought. We were feeling our way through a design space one sample at a time, in the dark.

So let's turn the lights on. Take each screw, dice the swing into 15° wedges, and certify every one. A cell is one proof: the ratchet stays 2 mm clear of the filter and the outlet through the entire wedge, for every filter from 28 to 40 mm across.

```text
screw \ swing     0  15  30  45  60  75  90 105 120 135 150 165 180 195 210 225 240 255 270 285 300 315 330 345  deg
  front right     P   o   o   o   o   o   o   f   f   f   f   f   P   P   P   P   P   P   P   P   P   P   P   P
  front left      f   f   f   f   f   f   f   f   P   P   P   P   P   P   P   P   P   P   P   P   P   P   P   P
  back left       P   P   P   P   P   P   P   P   P   P   P   P   P   P   P   P   f   f   f   f   f   f   f   f
  back right      P   P   P   P   P   P   P   P   P   P   P   P   f   f   f   f   f   o   o   o   o   o   o   P

   P  proven: the whole wedge is free, for every filter in the range
   f  too close to the filter, somewhere in the wedge
   o  too close to the outlet, somewhere in the wedge
```

That's 192 proofs in six seconds. A `P` doesn't mean a pose passed. It means a whole swept wedge of ratchet is clear, for a whole range of filters. Read along a row and you know how to service that screw: every one of them has at least half a turn of free swing.

![The ratchet's handle glowing red where it passes through the intake filter](/assets/blog/Geometry-as-Code-as-Tools/compressor-wrench-clash.png){: style="width: 80%; display: block; margin-left: auto; margin-right: auto"}

*An `f`, in person.*

Now somebody specifies the 60 mm filter. Ask again, for every filter from 28 to 60:

```text
screw \ swing     0  15  30  45  60  75  90 105 120 135 150 165 180 195 210 225 240 255 270 285 300 315 330 345  deg
  front right     P   o   o   o   o   o   f   f   f   f   f   f   f   P   P   P   P   P   P   P   P   P   P   P
  front left      f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f
  back left       f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f   f
  back right      P   P   P   P   P   P   P   P   P   P   P   f   f   f   f   f   f   f   o   o   o   o   o   P
```

The two left screws go dark at every angle. With the big filter on, the ratchet's head won't even seat beside it. Nobody planned that, and nobody looking at the model with the small filter in it would have guessed.

Today, a parametric model is a recipe that works near the values its author happened to try. Ask anyone who has opened someone else's feature tree and changed a dimension. **A model that ships with its certified region is a family of designs with a known boundary.**

## How much can you know without looking?

Count the dimensions in those four questions. The flywheel has three of space and one slider. The crank has space and time. The wrench makes five, with a swing and a filter size. And the anodized fit, with its three tolerances and a moving piston, makes seven. Every machine in a family, at every point in space and every instant, is one point in that bigger space, and each verdict above is a claim about all of them.

That's a lot of room. Ten samples along each of seven axes is ten million regenerated machines, and you still wouldn't know what happens between the samples. So the real question about a design tool is how much it can know without going there.

**Some of it is in the program.** Ask whether `liner.d(coat)` equals -0.5 at every point, for every bore and every coat, and it's `proven` in 136 evaluations. The compiler differentiated the source, and the answer came out with no position in it. Three more proofs like that one show the clearance only shrinks as the coat thickens, the piston fattens, or the bore tightens. I said nobody told the tool this fit was monotonic. Nobody had to. It's a fact about the code, true in all seven dimensions before anyone visits one, and it names the worst corner of the tolerance box before you've checked any of them.

**Some of it isn't.** Nothing in the crank's source says the rod strikes at 3.25 seconds. Somebody has to go and look, and that's where dimensions get expensive. Three things keep the bill down.

*Implicits make every question the same question.* Clearance between two B-reps is a search over pairs of points, one on each skin. Clearance between two fields is one function of one point. A slider or a clock is one more argument to that function, where a B-rep family can be a different pile of faces at every setting.

*Intervals swallow a dimension whole.* Evaluate a part over its entire tolerance band, and what comes back is the fattest part the drawing allows. Evaluate a mechanism over a span of time, and you get everything it passes through, the swept volume that B-rep kernels have dreaded for decades. Both come back a little fat, never thin. The crank's whole revolution cost 104,000 evaluations, against 249 for the one instant it's parked, and each wedge of the ratchet's swing is a single question.

*Unit gradients keep the bounds honest.* A field that never overstates distance can't change faster than you move, so its bounds over a box are as tight as the box is small. The prover throws away everything that isn't hugging a surface, and the work that's left follows the area of the two faces looking at each other, not the volume of the room or the size of the design space. Six dimensions in, two dimensions of actual work.

Two is still too many when the faces are big and the gap is thin, which describes every fit worth worrying about. But add two unit gradient fields across a gap and you get the [clearance field](/2023/07/01/two-body-field.html), which for a pin in its bore is the same number everywhere. A prover that knows that doesn't have to search the gap at all. An H7/g6 fit on a 20 mm pin, 3.5 micrometers a side, which search alone gave up on after 200,000 evaluations, becomes a proof in one. The compressor's piston in its liner, through the whole stroke, takes 46. The anodized fit, with all three tolerances loose and the crank turning, takes 181, where search alone gave up after 1.8 million. Two dimensions down to none.

There's a catch, and I like it. The trick works because the compiler can read, right there in the source, that the pin and its bore are turned about the same axis, so what one field adds, the other takes away. Hide that relationship, and the prover is back to searching. **In feature-based CAD, design intent is folklore for whoever opens the tree next. Here, it's what makes the proof cheap.**

## The fine print

Proving a clearance by search alone gets expensive as the gap gets thin: the cost grows with the facing area over the square of the margin. Refuting a bad fit is fast, because one bad box will do. Blessing a tight one is slow, because every box has to behave.

That's why every tight fit above leaned on the clearance field, and the clearance field is the newest code in this post. It can't yet see through a part that's been moved by a transform, or through a chamfered blend. Where it can't see, the prover goes back to searching, and a search that runs out of budget says `indeterminate`. When we replayed two thousand claims our agents made over the summer, about one in twenty-five still came back that way.

Two more for the lawyers:

* **A sign is easier to trust than a distance.** "These parts share no point" holds for any field with the right sign. "They're half a millimeter apart" also needs fields that never overstate distance. Plain unions and intersections behave. Some blends don't, and neither do lattices. This is the practical reason I keep going on about [unit gradient fields](/2023/05/05/what-is-offset.html).
* **There's no STEP.** What comes out of GSL is a picture, a mesh, and the field itself. When a part has to be machined from a drawing, it still gets remodeled as a B-rep. For now, fields are where a design gets figured out, and B-reps are where it gets released.

## Coming to a coding agent near you

[text-to-cad](https://github.com/earthtojake/text-to-cad) takes a different approach from OmegaAI. Instead of its own chat window, it's a pack of skills and a command line that rides along with whatever coding agent you already use, and its models are B-reps written in Python.

We're in the process of adding GSL as a second kind of model: a part written as a field, pictured by raymarching the field itself and never a mesh of it, exported as a mesh when you need one, and checked for printing or molding. The guidance we wrote for the agent fits on a bumper sticker: **answer from the field, never from a picture.**

The proof tools come next, and they set up an experiment I'm looking forward to: the same benchmark, run through two channels. One is our own purpose-built agent. The other is a general coding agent holding the same instruments as a command line. If the generalist does as well, we get to not write a great deal of software, which is my favorite kind.

<!-- TODO(Blake): the text-to-cad work is on unmerged branches; trim this to whatever you and Jake are comfortable saying. -->

## Onward with evaluations

Last time, I argued that geometry should be code so that AI could write it. It turns out the better reason is so that anyone, human or otherwise, can check it. Our current research thrust is shortening iteration loops with LLMs via implicit evaluation.

We're still a research consultancy, and we still prefer embedding with partners to shipping products. If you have a story about fit-level problems, we'd love to hear it. Drop me a message or comment on this post on [LinkedIn](https://www.linkedin.com/in/blakecourter/).

<!-- TODO(Blake): "try it" section: heading and lead-in, linking the omega-core post (/2026/11/18/omega-core.html) for the install. -->

The compressor is right here, once per question: [the flywheel](/assets/blog/Geometry-as-Code-as-Tools/models/compressor_flywheel.gsl), [the fit](/assets/blog/Geometry-as-Code-as-Tools/models/compressor_fit.gsl), [the crank](/assets/blog/Geometry-as-Code-as-Tools/models/compressor.gsl), and [the wrench](/assets/blog/Geometry-as-Code-as-Tools/models/compressor_wrench.gsl). Break one and see what the counterexample says.

### Technical notes

Claude wrote the compressor and ran the proofs, which seems only fair. The pictures are CPU raymarches of the fields from `gsl render`; nothing in this post was ever meshed.

<!-- TODO(Blake): thanks and postscript. -->
