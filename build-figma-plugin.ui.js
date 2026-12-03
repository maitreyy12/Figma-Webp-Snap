// Enable inline WebAssembly bundling for offline libwebp encoding inside Figma's sandbox.
module.exports = function (buildOptions) {
  return {
    ...buildOptions,
    target: "chrome91",
    loader: {
      ...buildOptions.loader,
      ".wasm": "binary",
    },
  };
};
