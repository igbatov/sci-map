const functions = require("firebase-functions/v1");

// Recompute from the current votes on every transaction attempt. Trigger events
// can be repeated or arrive out of order. The aggregate is outside the trigger.
exports.GetOnNodeRatingChange = (db) => functions
    .runWith({failurePolicy: true})
    .database.ref("/node_rating/{nodeID}/{uid}/value")
    .onWrite((change, context) => {
      const ref = db.ref(`node_rating/${context.params.nodeID}`);
      return ref.transaction((current) => {
        let sum = 0;
        let count = 0;
        for (const [uid, vote] of Object.entries(current || {})) {
          if (uid === "value" || !vote) continue;
          const score = vote.value;
          if (Number.isInteger(score) && score >= 1 && score <= 5) {
            sum += score;
            count++;
          }
        }
        return Object.assign({}, current, {value: count ? sum / count : 0});
      });
    });
