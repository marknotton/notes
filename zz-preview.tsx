import ReactDOM from "react-dom/client"
import { ApiPanel } from "./src/account/ApiPanel"
import { ConnectDialog } from "./src/account/ConnectDialog"
const dialogs = { confirm: async () => true } as never
const show = new URLSearchParams(location.search).get("show")
ReactDOM.createRoot(document.getElementById("root")!).render(show === "connect" ? <ConnectDialog requestId="abc" onClose={() => {}} /> : <div className="settings"><ApiPanel user={{ uid: "x" } as never} dialogs={dialogs} /></div>)
