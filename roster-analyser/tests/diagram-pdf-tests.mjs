import assert from "node:assert/strict";
import { diagramDays,parseDiagramPages,mergeMasterDiagrams } from "../diagram-pdf.mjs";
import { toReferenceMaster } from "../roster-format.mjs";
const block=(days,job,start,finish,duration,km)=>`${days} No. ${job} Sign on ${start} Depot Time off duty : ${finish} Total shift : ${duration} Distance: ${km} Km`;
const text=block("Mon-Thu","001","2200","0630","0830","123.456");
const diagrams=parseDiagramPages({pages:[{pageNumber:1,text:text+" "+text+" "+block("Fri","1","2100","0530","0830","0.000")}]});
assert.equal(diagrams.shifts.length,2);
assert.equal(diagrams.sources.length,3);
assert.equal(diagrams.shifts[0].jobNumber,"1");
assert.equal(diagrams.shifts[0].finishDayOffset,1);
assert.equal(diagrams.shifts[0].kilometres,123.456);
assert.equal(diagrams.shifts[1].kilometres,0);
const amended = text.replace("No. 001 Sign on", "No. 001 STN's 0187-2026 92-V Sign on");
assert.equal(parseDiagramPages({pages:[{pageNumber:1,text:amended}]}).shifts[0].kilometres,123.456);
assert.deepEqual(diagramDays("Fri-Mon,Wed"),[0,1,3,5,6]);
assert.throws(()=>parseDiagramPages({pages:[{pageNumber:1,text:text+" "+block("Mon","1","2200","0630","0830","99") }]}),/Conflicting/);
assert.throws(()=>parseDiagramPages({pages:[{pageNumber:1,text:block("Mon","2","2200","0630","0800","0") }]}),/Invalid diagram times/);
assert.throws(()=>parseDiagramPages({pages:[{pageNumber:1,text:"Mon No. 2 Sign on 2200"}]}),/Missing diagram fields/);
assert.throws(()=>parseDiagramPages({pages:[{pageNumber:1,text:"Mon No. 2 unsupported heading"}]}),/Unrecognised/);
const master={schemaVersion:2,depot:"example",role:"driver",roster:"current",shifts:[
  {id:"shift-1",jobNumber:"1",startTime:"22:00",finishTime:"06:30",finishDayOffset:1,kilometres:null,days:[1]},
  {id:"shift-2",jobNumber:"1",startTime:"21:30",finishTime:"06:00",finishDayOffset:1,kilometres:null},
  {id:"shift-3",jobNumber:"SBY",startTime:"05:00",finishTime:"13:00",finishDayOffset:0,kilometres:null},
],lines:[{lineNumber:1,days:Array.from({length:14},(_,dayIndex)=>({dayIndex,...(dayIndex===1?{shiftId:"shift-1"}:dayIndex===2?{shiftId:"shift-2"}:dayIndex===3?{shiftId:"shift-3"}:{status:"off"})}))}]};
const before=structuredClone(master);
const combined=mergeMasterDiagrams(master,diagrams);
assert.deepEqual(master,before);
assert.deepEqual(toReferenceMaster(combined.data).masterRoster,toReferenceMaster(master).masterRoster);
assert.equal(combined.data.lines[0].days[1].shiftId,"diagram-0001");
assert.equal(combined.mismatches.length,1);
assert.equal(combined.missing.length,1);
assert.equal(combined.data.shifts.find(s=>s.id==="shift-2").kilometres,null);
assert.equal(combined.data.shifts.find(s=>s.id==="shift-3").kilometres,null);
const defunct = mergeMasterDiagrams({...master,roster:"defunct"},diagrams);
assert.equal(defunct.data.roster,"defunct");
assert.deepEqual(toReferenceMaster(defunct.data).masterRoster,toReferenceMaster(master).masterRoster);
console.log("PASS PDF diagrams preserve day variants, duplicates, zero distances and midnight finishes; merging preserves line times and missing distances; conflicts and invalid fields fail");
