export function exactCountTarget<T extends {canonical_product_id:string}>(targetId:string|null,canCount:boolean|undefined,products:readonly T[]|undefined,previouslyOpened:string|null):T|null;
