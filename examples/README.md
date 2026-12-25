# Example

`bakery` is a small menu page for a screen in a shop. It works in every browser of today. In the engine of a 2019 TV the screen stays black, because of one `?.` in `menu.js`.

```sh
npx github:Capys-Corporation/old-screen-doctor check examples/bakery --report report
```

To see it pass, change `item.oven?.hot` to `item.oven && item.oven.hot` and run it again.
