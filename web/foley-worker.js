// Computes the sounds away from the page. Takes a list of [name, take] and answers one by one.
import { render } from "./foley.js";

onmessage = ({ data }) => {
  for (const [name, take] of data) {
    const samples = render(name, take);
    postMessage([name, take, samples], [samples.buffer]);
  }
};
