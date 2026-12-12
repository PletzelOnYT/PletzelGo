import { generateAboutArtifacts } from '../src/about-metadata.js';

const { runtimeMetadata, licensesManifest } = generateAboutArtifacts();
const missingLicenseTexts = licensesManifest.dependencies.filter((dependency) => !dependency.licenseText);

console.log(
  `Generated About metadata for ${licensesManifest.dependencies.length} direct runtime dependencies. ` +
  `Build ${runtimeMetadata.buildIdentifier} at ${runtimeMetadata.buildDate}; ` +
  `commit ${runtimeMetadata.commitId || runtimeMetadata.commitStatus}.`
);

if (missingLicenseTexts.length) {
  console.warn('Installed dependencies without bundled license text:', missingLicenseTexts.map(({ name, license }) => `${name} (${license || 'no license identifier'})`).join(', '));
}
