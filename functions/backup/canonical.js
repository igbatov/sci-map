// JSON object key order is insignificant. Array order and numeric precision matter.
function canonical(value) {
  return JSON.stringify(value, (_, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || JSON.isRawJSON(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
  });
}

module.exports = {canonical};
