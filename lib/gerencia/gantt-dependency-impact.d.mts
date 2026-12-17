export type DependencyTask={key:string;unit:string;priority:string;dependsOn:readonly string[]};
export type DependencyIndex<T extends DependencyTask>={tasksByKey:Map<string,T>;successors:Map<string,string[]>};
export type DependencyImpact<T extends DependencyTask>={
  root:T;upstream:T[];downstream:{task:T;path:string[];depth:number;crossArea:boolean}[];
  directCount:number;indirectCount:number;crossAreaCount:number;otherAreas:string[];
};
export function buildDependencyIndex<T extends DependencyTask>(tasks:readonly T[]):DependencyIndex<T>;
export function dependencyImpact<T extends DependencyTask>(index:DependencyIndex<T>,selected:string):DependencyImpact<T>|null;
export function strongestCrossAreaDependencies<T extends DependencyTask>(index:DependencyIndex<T>,limit?:number):DependencyImpact<T>[];
