# Make your first bot

You will turn a snake that wins 1 match in 4 into one that wins 3 in 4. You need a browser and about 20 minutes. You do not need to know much JavaScript.

Start the site with `pnpm dev` and open http://localhost:5173/play. Everything below also works on a phone.

## 1. Watch the snake you already have

The page opens with a snake that works. Every turn, Arena calls your `act` function with everything it can see, and you return `'up'`, `'down'`, `'left'` or `'right'`:

```js
function act(observation) {
  return 'up'
}
```

The starter bot looks at the four moves, throws away the ones that would kill it, and takes the first one left. It has no plan. Press **Run match**, or Ctrl+Enter, a few times and see how it dies.

Then press **Run 20**. Four snakes play, so pure luck is 5 wins of 20.

## 2. Go for food

Longer snakes win head-on crashes. Find `TRY THIS` in the code and delete the `//` in front of the two lines below it:

```js
  const food = nearest(head, observation.food)
  safeMoves.sort((a, b) => distance(step(head, a), food) - distance(step(head, b), food))
```

Now the safe moves are sorted, and the one that ends nearest to food comes first.

## 3. Do not crash into bigger snakes

Watch a few losses. Often two snakes step onto the same tile and the longer one lives. Add this at the bottom of your code:

```js
/** True if a snake that would win a head-on crash could also step here. */
function isRisky(tile, me, observation) {
  return observation.snakes.some(
    (snake) => snake.id !== me.id && snake.length >= me.length && distance(snake.body[0], tile) === 1,
  )
}
```

Then change the last line of `act` to these two:

```js
  const calmMoves = safeMoves.filter((move) => !isRisky(step(head, move), me, observation))
  return calmMoves[0] ?? safeMoves[0] ?? 'up'
```

`??` means "or, if there is none". So: a calm move, or else any safe move, or else up and hope.

## 4. Do not walk into dead ends

Your snake now dies in small pockets it cannot leave. So before each move, check that it leaves room for your whole body. Add this at the bottom:

```js
/** True if we could still reach this many tiles from here. */
function hasRoom(start, needed, observation) {
  const seen = [start]
  for (const tile of seen) {
    if (seen.length >= needed) return true
    for (const move of Object.keys(MOVES)) {
      const next = step(tile, move)
      const known = seen.some((s) => s.x === next.x && s.y === next.y)
      if (!known && isFree(next, observation)) seen.push(next)
    }
  }
  return seen.length >= needed
}
```

And make the end of `act` look like this:

```js
  const calmMoves = safeMoves.filter((move) => !isRisky(step(head, move), me, observation))
  const roomyMoves = calmMoves.filter((move) => hasRoom(step(head, move), me.length, observation))
  return roomyMoves[0] ?? calmMoves[0] ?? safeMoves[0] ?? 'up'
```

## How much each step helps

We played 200 matches with each version against two Wobbles and a Glutton, the opponents the page starts with:

| Your bot | Wins |
| --- | --- |
| Step 1, the starter | 25% |
| Step 2, food | 34% |
| Step 3, no big crashes | 48% |
| Step 4, no dead ends | 72% |

**Run 20** gives a rougher number, because 20 matches is not many. To measure properly, save your code as `my-bots/snake.js` in the project folder (git ignores `my-bots`) and run:

```
pnpm match my-bots/snake.js random random greedy --games 200
```

## Now beat Surveyor

Change one opponent to Surveyor and your 72% drops to about 38%. Some ideas:

- `hasRoom` treats every tail as a wall, but a tail moves away next turn unless its snake eats.
- Food is not worth it when you are already the longest. Try staying near the centre.
- `observation.nextSafe` shows where the floor falls next, and `shrinksIn` says when.
- Step next to the head of a *shorter* snake. It has to run.

## Good to know

- `console.log(...)` shows up under the board, next to the turn that wrote it.
- **Retry same start** plays the same board again, so you can see whether your change helped.
- A crash, a move that is not a move, or thinking for too long is a strike. The third strike puts you out.
- `Math.random()` works, and gives the same numbers again for the same start. `Date` never moves. There is no `fetch`.
- Variables outside `act` keep their value until the match ends, so your snake can remember things.

When you are happy, press **Submit to ladder**. Then `pnpm ladder --round my-first` plays a ranked round on your computer.

Found a trick nobody uses? We would love more house bots. See [CONTRIBUTING.md](../CONTRIBUTING.md).
