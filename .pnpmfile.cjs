function readPackage(pkg) {
  if (
    pkg.name === "typescript-eslint" ||
    (pkg.name && pkg.name.startsWith("@typescript-eslint/"))
  ) {
    if (pkg.peerDependencies && "typescript" in pkg.peerDependencies) {
      delete pkg.peerDependencies.typescript;
    }
    pkg.dependencies = {
      ...pkg.dependencies,
      typescript: "npm:@typescript/typescript6@^6.0.2",
    };
  }
  return pkg;
}

module.exports = {
  hooks: {
    readPackage,
  },
};
