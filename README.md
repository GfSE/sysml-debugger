# SysML v2 debugger

Step through a SysML v2 model like a debugger steps through code. Open a model in the browser, pick a use case,
an action or a state machine, and go block by block. Watch values change, and see where a requirement breaks.
Write tests in the model, and run them on every push.

**[Try it in the browser](https://gfse.github.io/sysml-debugger/)** · nothing to install

![The battery example: the robot is home, but the charge fell to 7 % and the requirement "reserve" is violated](docs/screenshot.png)

## Try it

1. The page opens with a small cleaning robot. Press **Run**. The robot gets home, but the battery drops below 10 %.
2. Press **Restart**, set `returnAt` to 25 under *Values*, press **Run** again. Now the requirement holds.
3. Pick `lampStates` for a state machine: battery, button, LED.
4. Open your own model: **Open files**, **Open folder**, or drop the files on the page.

**From GitHub** reads a public repository. A link can do the same, for example the
[GfSE vacuum robot](https://gfse.github.io/sysml-debugger/?repo=https://github.com/GfSE/mbse_ag_vacuum-cleaner-robot-example/tree/master/Functions/VacuumingRoboterSystem).

Files you open stay on your computer. [OpenSysML](https://github.com/Open-MBEE/OpenSysML) runs inside the page and
reads them there. It loads once with your first model, about 16 MB.

## What your model needs

| You want to | The model needs |
|---|---|
| step through a flow | an order: `first check then clean;` |
| step through states | a `state` with transitions |
| see values change | a start value, `attribute charge : Real default := 60;`, and `assign charge := charge - 12;` in an action |
| check a requirement | `require constraint { robot.charge >= 10 }` and `satisfy reserve by vacuum;` |
| test a behavior | a `verification`, see below |

Where the model leaves something open, the page asks you. All of this is in
[VacuumBattery.sysml](examples/battery/VacuumBattery.sysml), about 60 lines. Its numbers are invented.

## Test the behavior of your model

A test is a `verification` in the model: start values, a requirement, and what to run.

```
verification earlyReturn {
    subject robot : Robot { attribute :>> returnAt := 25; }
    objective { verify reserve; }
    perform robot.cleanRoom;
}
```

The requirement has to hold at **every step**, not only at the end. There are three results:

- **passed**: it held all the way.
- **failed**: it was violated, and the result names the step.
- **undecided**: a value is missing, the requirement is only text, or the model asks a question the test does not answer.
  This never counts as passed.

A test may only change values the model declares with `default`. It answers an open question of the model like this:
`perform robot.start { action :>> check { out attribute :>> ready := true; } }`. A use case runs with
`include use case run : CleanFloor;`.

The page lists the tests of a model with their results; **Show** steps through one. In a terminal:

    node tools/test-model.js path/to/model

On every push, with GitHub Actions:

```yaml
name: Behavior tests
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: GfSE/sysml-debugger@main
        with:
          model: path/to/model
```

The summary of the run links every test to the debugger, so you can step through the one that failed
(public repositories only).

## Limits

This is a tool for understanding a model. It is not evidence for safety or certification.

- **One behavior at a time.** Signals appear in the log but do not reach other parts.
- **States:** no parallel regions, no transitions out of an enclosing state. `do` behavior runs once, on entry.
- **Tests:** no state machines yet, because they need signals. A test gives values and answers, it does not change steps:
  a step written inside a `verification` makes the result undecided. Put it into the model, for example into a special robot.
- **Blocks without an order** and parallel branches run one after another. Another order may give another result.
- **Expressions:** arithmetic, comparisons, `and or xor not implies`, `if ? else`, `min max abs`, enumerations, common units.
  Anything else is unknown, and the page asks instead of guessing. `while` and `for` loops inside an action are not
  carried out; what they write becomes unknown.
- **Several parts of the same kind:** a requirement on one of them stays undecided if the run changed the shared definition.
- **Two blocks running the same action definition at once** share its local values.
- **Time** passes only through `after ...` triggers.

## Take part

Found a model that does not work? Open an issue with the smallest model that shows it.

To change the code you need [Node.js](https://nodejs.org) 22 or newer. Open a terminal in this folder:

    npm test                # unit tests, a few seconds
    npm run test:compare    # random models: same result as OpenSysML's own runtime?
    npx http-server         # serves the page on your computer

Nothing else to install. GitHub runs both tests on every push. Fixing a bug? First add a test to
`test/unit.test.js` that shows it.

| File | Job |
|---|---|
| `src/opensysml.js`, `src/worker.js` | run OpenSysML in the background and ask it for the graph of each behavior |
| `src/reader.js` | finds the behaviors, resolves names and start values |
| `src/values.js` | evaluates expressions |
| `src/engine.js` | steps through the graphs, sets values, checks requirements |
| `src/tests.js` | runs the verifications of a model |
| `tools/test-model.js`, `action.yml` | the same in a terminal and on GitHub |
| `index.html` | the page |

OpenSysML 0.13 exports no graph for use cases, so they are read as actions. After changing an example, run
`node tools/build-examples.js examples/examples.json "Battery example=examples/battery" "Lamp example=examples/lamp"`.

## Host your own copy

Fork the repository, then Settings → Pages → *Deploy from a branch* → `main`, `/ (root)`. Opening `index.html` by
double click does not work: browsers do not let a page on disk load the reader.

## How it was built

Idea and direction: [Hendrik Dahmke](https://thesystemsengineer.net), lead of the GfSE working group on SysML v2.
The code was written with [Claude](https://claude.com), an AI model by Anthropic. The tests above compare its results
with OpenSysML's own runtime.

## License

[Apache License 2.0](LICENSE). Parts of other projects are listed in [NOTICE](NOTICE).
