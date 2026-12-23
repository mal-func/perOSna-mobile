const { withAppBuildGradle } = require("expo/config-plugins");

// Signs release builds with your own key when PEROSNA_KEYSTORE_PATH is set.
// Without it the template's debug key is used, which is for testing only.
const SIGNING = `
// perosna-release-signing
if (System.getenv("PEROSNA_KEYSTORE_PATH")) {
    android {
        signingConfigs {
            perosnaRelease {
                storeFile file(System.getenv("PEROSNA_KEYSTORE_PATH"))
                storePassword System.getenv("PEROSNA_KEYSTORE_PASSWORD")
                keyAlias System.getenv("PEROSNA_KEY_ALIAS")
                keyPassword System.getenv("PEROSNA_KEY_PASSWORD")
            }
        }
        buildTypes {
            release {
                signingConfig signingConfigs.perosnaRelease
            }
        }
    }
}
`;

module.exports = (config) => withAppBuildGradle(config, (result) => {
  if (!result.modResults.contents.includes("perosna-release-signing")) result.modResults.contents += SIGNING;
  return result;
});
