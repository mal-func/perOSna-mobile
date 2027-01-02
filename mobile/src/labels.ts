/** What a stored item type is called on screen. Domains are stored as "life_area", which older data and backups use. */
export const typeName = (type: string): string => type === "life_area" ? "domain" : type.replace(/_/g, " ");
