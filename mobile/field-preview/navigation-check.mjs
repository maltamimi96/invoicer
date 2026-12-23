// Exercise native component logic with DOM substitutes, not a device layout test.
import { build } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
import { project } from "./snapshot.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const jobs = project(JSON.parse(fs.readFileSync(process.argv[2])));
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const mock = `
import React from "react"
export const Clipboard={},Share={},Linking={};export const RefreshControl=()=>null,Modal=({children,visible})=>visible===false?null:children,Image=()=>null,ActivityIndicator=()=>null,useSafeAreaInsets=()=>({bottom:0}),AppState={currentState:"active",addEventListener:(_,fn)=>{listeners.add(fn);return {remove:()=>listeners.delete(fn)}}}
const listeners=new Set()
window.setState=state=>{AppState.currentState=state;listeners.forEach(fn=>fn(state))}
export const Alert={alert(a,b,actions){window.dismiss=actions}},StyleSheet={create:s=>s},Platform={OS:"android"},useWindowDimensions=()=>({width:innerWidth,fontScale:1})
const sub=()=>({remove(){}})
export const BackHandler={addEventListener:(_,cb)=>{window.backKey=cb;return sub()}},Keyboard={isVisible:()=>false,addListener:sub},AccessibilityInfo={isReduceTransparencyEnabled:async()=>false,addEventListener:sub}
export const View=({children,testID})=>React.createElement('div',{'data-testid':testID},children),Text=({children})=>React.createElement('span',null,children)
export const ScrollView=View,KeyboardAvoidingView=View,SafeAreaProvider=View,SafeAreaView=View,StatusBar=()=>null
export const Pressable=({children,onPress,disabled,accessibilityLabel,accessibilityRole,accessibilityState})=>React.createElement('button',{onClick:onPress,disabled,role:accessibilityRole,'aria-label':accessibilityLabel,'aria-selected':accessibilityState?.selected},children)
export const TextInput=({value,onChangeText,placeholder})=>React.createElement('input',{value,onChange:e=>onChangeText(e.target.value),placeholder})
export const FlatList=({data,renderItem,keyExtractor,ListEmptyComponent,ListHeaderComponent})=>React.createElement(React.Fragment,null,ListHeaderComponent,data.length?data.map(item=>React.createElement('div',{key:keyExtractor(item),'data-row':keyExtractor(item)},renderItem({item}))):ListEmptyComponent)
`;
const entry = path.join(root, "test-field-entry.js");
const result = await build({
  root,
  configFile: false,
  logLevel: "error",
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: [{ find: /^lucide-react-native$/, replacement: "lucide-react" }],
  },
  plugins: [
    {
      name: "standins",
      enforce: "pre",
      resolveId(id) {
        if (id === "./ChatMedia")
          return path.join(root, "mock-native-media.js");
        if (id === "react-native-svg/css" || id === "react-native-svg")
          return path.join(root, "mock-svg.js");
        if (id === "react-native-gesture-handler" || id === "./Swipe")
          return path.join(root, "mock-swipe.js");
        if (id === entry) return id;
        if (["react-native", "react-native-safe-area-context"].includes(id))
          return path.join(root, "mock-field.js");
      },
      load(id) {
        if (id.endsWith("/mock-native-media.js"))
          return "export const MediaCard=()=>null,cleanupMedia=()=>{}";
        if (id.endsWith("/mock-svg.js"))
          return 'export const SvgCss=()=>null,Path="path",Rect="rect",Defs="defs",LinearGradient="linearGradient",Stop="stop";export default "svg"';
        if (id.endsWith("/mock-swipe.js"))
          return "export const GestureHandlerRootView=({children})=>children; export default GestureHandlerRootView";
        if (id.endsWith("/mock-field.js")) return mock;
        if (id === entry)
          return `import React from 'react';import {createRoot} from 'react-dom/client';import App from './mobile/src/field-preview/App';import JobRoom from './mobile/src/field-preview/JobRoom';
import {useActivity} from './mobile/src/field-preview/useActivity';
const root=createRoot(document.body);
window.calls=[];
function ActivityProbe({covered}){
 const activity=useActivity({
   writable:true,choices:[{id:'a',kind:'person',label:'Ahmed Ali'}],
   messages:[{id:'old',mine:false},{id:'new',mine:false},{id:'out',mine:true}],
   markVisible:async ids=>window.calls.push({read:ids}),
   status:async request=>{
     window.calls.push(request);
     return {typing:['a'],receipts:[],latest_id:'new'};
   }
 },covered);
 React.useEffect(()=>{
   activity.row('old',0,100);
   activity.row('new',600,130);
   activity.resize(250,500);
 },[]);
 window.activity=activity;
 return React.createElement('span',null,activity.label);
}
window.probe=covered=>root.render(React.createElement(ActivityProbe,{covered}));
window.signedIn=(role,staffReady=true,rich=false)=>{
const job={id:'local',number:'WO-9',title:'Test site',scheduled_date:null,status:'assigned',latest:{content:'Check sheets',created_at:new Date().toISOString()}};
const canAssign=role==='owner',canPost=role!=='viewer';
const room={load:async()=>({job,role,canAssign,canPost,messages:[{id:'x',content:'Check sheets',author:'Team',created_at:job.latest.created_at}],tasks:[],materials:[{id:'y',name:'Metal sheets',qty:12}],people:[]})};
const load=room.load;
room.load=async (id,early)=>{
 const data=await load();
 if(window.delayWorkspace && early){
   early({...data,tasks:[],materials:[]});
   await new Promise(done=>{window.finishWorkspace=done});
 }
 return data;
};
const staff={userId:'staff',canWrite:canPost,list:async()=>{
 if(!staffReady)throw Error('UNAVAILABLE');
 const extra=rich?[{id:'next',kind:'group',title:'Next team',participants:[],updated_at:job.latest.created_at}]:[];
 return {threads:[...extra,{id:'chat',kind:'group',title:'Test team',participants:[],updated_at:job.latest.created_at,latest:{body:'Private message'}}],people:[]}
},messages:async()=>{
 if(window.delayStaff)await new Promise(done=>{window.resumeStaff=done});
 return [];
}};
const integration=rich ? {
 api:{uid:"tester",businessId:"local"},
 Notifications:(props)=>{
  React.useEffect(()=>{window.listenerMounts=(window.listenerMounts||0)+1},[]);
  React.useEffect(()=>{window.tapAlert=props.open;return ()=>{delete window.tapAlert}},[props.open]);
  return null;
 },
 Thread:({target,context,onDraft,revocation,disabled,draftOnly})=>{
  window.draftOnly=draftOnly;
  window.revokeThread=revocation;
  window.blockedThread=disabled;
  const [draft,edit]=React.useState('');
  React.useEffect(()=>{onDraft(Boolean(draft),false)},[draft]);
  return React.createElement('div',null,
   React.createElement('span',null,'Thread '+target.id),
   React.createElement('input',{placeholder:'Rich draft',value:draft,onChange:e=>edit(e.target.value)}),
   React.createElement('button',{onClick:()=>context.navigate({kind:'staff',id:'next'})},'Open team link'));
 }
}:undefined;
root.render(React.createElement(App,{key:role+staffReady+rich,integration,snapshot:{jobs:[job],asOf:new Date().toISOString()},account:{name:'Test business',role},created:()=>{},room,Room:JobRoom,staff}));
};
window.update=(snapshot)=>root.render(React.createElement(App,{snapshot}));window.update(window.snapshot)`;
      },
    },
  ],
  build: {
    write: false,
    lib: { entry, formats: ["iife"], name: "test" },
    minify: false,
  },
  define: { "process.env.NODE_ENV": '"production"' },
});
const browser = await chromium.launch();
try {
  const p = await browser.newPage();
  p.setDefaultTimeout(3000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/*", (r) => r.abort());
  await p.evaluate((snapshot) => {
    window.snapshot = snapshot;
    window.require = () => null;
  }, jobs);
  await p.addScriptTag({ content: result[0].output[0].code });
  const tab = (name) => p.getByRole("tab", { name, exact: true }).click();
  const rows = p.locator("[data-row]");
  const first = jobs.jobs[0].number;
  await tab("Jobs");
  await p.getByPlaceholder("Search work order number").fill(first);
  assert.equal(await rows.count(), 1);
  await rows.first().getByRole("button").click();
  await p.getByRole("button", { name: "Open notes" }).click();
  assert.equal(await p.getByRole("tab").count(), 0);
  await p.getByPlaceholder("Private note").fill("Check handoff");
  await p.getByRole("button", { name: "Add private note" }).click();
  await p.evaluate(() => window.backKey());
  await tab("Chats");
  assert.equal(await rows.count(), jobs.jobs.length);
  assert((await rows.first().textContent()).includes("Check handoff"));
  await tab("Jobs");
  assert.equal(await rows.count(), 1);
  await tab("Schedule");
  const order = await rows.evaluateAll((nodes) =>
    nodes.map((n) => n.dataset.row),
  );
  assert.deepEqual(
    order,
    [...jobs.jobs]
      .sort((a, b) =>
        (a.scheduled_date || "9999").localeCompare(b.scheduled_date || "9999"),
      )
      .map((j) => j.number),
  );
  await tab("More");
  await p.getByRole("button", { name: /Active jobs/ }).click();
  assert.equal(
    await rows.count(),
    jobs.jobs.filter((j) => ["in_progress", "assigned"].includes(j.status))
      .length,
  );
  await tab("Chats");
  await rows.first().getByRole("button").click();
  await p.evaluate(() =>
    window.update({
      ...window.snapshot,
      jobs: window.snapshot.jobs.map((j, i) =>
        i === 0 ? { ...j, status: "reviewed" } : j,
      ),
    }),
  );
  await p.getByText("Reviewed", { exact: true }).waitFor();
  await p.evaluate(() =>
    window.update({ ...window.snapshot, jobs: window.snapshot.jobs.slice(1) }),
  );
  await p.getByRole("tab", { name: "Chats" }).waitFor();
  assert.equal(await rows.count(), jobs.jobs.length - 1);
  assert.equal(await p.getByPlaceholder("Private note").count(), 0);
  const button = (name) => p.getByRole("button", { name, exact: true });
  await p.evaluate(() => window.signedIn("owner"));
  await p.getByText("Private message", { exact: true }).waitFor();
  const privacy = async (label) => {
    await button(label).waitFor();
    for (const state of ["inactive", "background", "active"]) {
      await p.evaluate((value) => window.setState(value), state);
      await button(label).waitFor({
        state: state === "active" ? "visible" : "hidden",
      });
    }
  };
  await tab("More");
  await privacy("Close menu");
  await button("Close menu").click();
  await button("Groups").click();
  assert.equal(await rows.count(), 1);
  await p.getByText("Private message", { exact: true }).click();
  const staffDraft = p.getByPlaceholder("Message participants…");
  assert.equal(await p.getByRole("tab", { name: "Schedule" }).count(), 0);
  await staffDraft.fill("Hold this draft");
  await button("Back to chats").click();
  assert.equal(await p.evaluate(() => window.dismiss[0].text), "Keep editing");
  assert.equal(await staffDraft.inputValue(), "Hold this draft");
  await p.evaluate(() => {
    window.dismiss[1].onPress();
    window.dismiss = null;
  });
  await p.getByText("Private message", { exact: true }).waitFor();

  await p.getByRole("tab", { name: "Schedule" }).waitFor();
  await button("All").click();
  await button("Options for Test site").click();
  await privacy("Mark unread");
  await button("Mark unread").click();
  await button("Unread").click();
  assert.equal(await rows.count(), 1);
  await button("Options for Test site").click();
  await button("Materials").click();
  await p.getByText("Metal sheets", { exact: true }).waitFor();
  await tab("Chat");
  await button("Message actions for Team").click();
  await button("Reply").click();
  await p.getByPlaceholder("Message…").fill("Draft reply");
  assert.equal(
    await p.getByRole("tab", { name: "Jobs", exact: true }).count(),
    0,
  );
  await p.evaluate(() => window.backKey());
  assert.equal(await p.evaluate(() => window.dismiss[0].text), "Keep editing");
  assert.equal(
    await p.getByPlaceholder("Message…").inputValue(),
    "Draft reply",
  );
  await p.evaluate(() => {
    window.dismiss = null;
  });
  await button("Message actions for Team").click();
  await privacy("Create task from message");
  await button("Create task from message").click();
  await p.locator("input").first().waitFor();
  assert(
    (await p.locator("input").first().inputValue()).includes("Check sheets"),
  );
  await p.evaluate(() => window.backKey());
  assert.equal(await p.evaluate(() => window.dismiss[0].text), "Keep editing");
  assert(
    (await p.locator("input").first().inputValue()).includes("Check sheets"),
  );
  await p.evaluate(() => window.dismiss[1].onPress());
  await button("All").click();
  await button("Add new").click();
  await button("Staff chat").click();
  await button("Group conversation").waitFor();
  await p.evaluate(() => window.signedIn("viewer", false));
  await button("Options for Test site").waitFor();
  assert.equal(await button("Add new").count(), 0);
  assert.equal(await button("Groups").count(), 0);
  await button("Options for Test site").click();
  assert.equal(await button("Create task").count(), 0);
  await button("Open chat").click();
  await button("Message actions for Team").click();
  assert.equal(await button("Create task from message").count(), 0);
  assert.equal(await button("Send update").count(), 0);
  // A staff link must change the conversation even though the user stays the same.
  await p.evaluate(() => window.signedIn("owner", true, true));
  await p.evaluate(() => { window.delayStaff = true; });
  await p.getByText("Private message", { exact: true }).click();
  await p.getByTestId("chat-opening").waitFor();
  await p.getByText("Test team", { exact: true }).waitFor();
  assert.equal(await p.getByPlaceholder("Rich draft").count(), 0);
  await p.waitForFunction(() => !!window.resumeStaff);
  await p.evaluate(() => { window.delayStaff = false; window.resumeStaff(); });
  await p.getByText("Thread chat", { exact: true }).waitFor();
  const richDraft = p.getByPlaceholder("Rich draft");
  await richDraft.fill("Private draft");
  await button("Open team link").click();
  assert.equal(await p.evaluate(() => window.dismiss[0].text), "Keep editing");
  assert.equal(await richDraft.inputValue(), "Private draft");
  await p.evaluate(() => window.dismiss[1].onPress());
  await p.getByText("Thread next", { exact: true }).waitFor();
  assert.equal(await richDraft.inputValue(), "");
  await p.evaluate(() => window.tapAlert({ kind: "job", id: "local" }, "x"));
  await p.getByText("Thread local", { exact: true }).waitFor();
  assert.equal(await p.getByRole("tab", { name: "Schedule" }).count(), 0);
  await p.evaluate(() => window.tapAlert({ kind: "staff", id: "chat" }, "s1"));
  await p.getByText("Thread chat", { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => window.listenerMounts), 1);
  // A late workspace response must never resurrect a revoked conversation.
  await p.evaluate(() => {
    window.delayWorkspace = true;
    window.tapAlert({ kind: "job", id: "local" }, "x");
  });
  await p.getByText("Thread local", { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => window.blockedThread), true);
  assert.equal(await p.evaluate(() => window.draftOnly), true);
  await p.evaluate(() => window.revokeThread());
  await button("Retry job").waitFor();
  await p.evaluate(async () => {
    window.finishWorkspace();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await richDraft.count(), 0);
  assert.equal(await p.getByText("Thread local", { exact: true }).count(), 0);
  // The real visibility controller receives synthetic row positions.
  await p.evaluate(() => window.probe(false));
  await p.getByText("Typing…").waitFor();
  await p.waitForFunction(() =>
    window.calls.some((c) => c.seen?.includes("new")),
  );
  const calls = await p.evaluate(() => window.calls);
  assert.deepEqual(calls[0].delivered, ["old", "new"]);
  assert.deepEqual(calls[0].mine, ["out"]);
  assert.ok(
    !calls.some((c) => c.read?.includes("old") || c.seen?.includes("old")),
  );
  await p.evaluate(() => window.activity.edit(true));
  await p.waitForFunction(() => window.calls.some((c) => c.typing === true));
  await p.evaluate(() => window.setState("inactive"));
  await p.waitForFunction(() => window.calls.some((c) => c.typing === false));
  await p.evaluate(() => {
    window.activity.resize(250, 0);
    window.probe(true);
  });
  await p.getByText("Typing…").waitFor({ state: "hidden" });
  await p.evaluate(() => window.setState("active"));
  await p.waitForTimeout(700);
  assert.equal(
    await p.evaluate(() => window.calls.some((c) => c.seen?.includes("old"))),
    false,
  );
  await p.evaluate(() => window.probe(false));
  await p.waitForFunction(() =>
    window.calls.some((c) => c.seen?.includes("old")),
  );
  assert.deepEqual(errors, []);
  console.log("Navigation logic passed");
} finally {
  await browser.close();
}
