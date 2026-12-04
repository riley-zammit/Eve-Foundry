import { setup } from "../../../test/support/global-setup";

// Creates and migrates foundry_test, as the integration tests' global setup does.
export default async function globalSetup() {
    await setup();
}
