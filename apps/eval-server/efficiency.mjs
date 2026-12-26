// Counts observable events, without guessing the model's intent or scoring its reasoning.
export function efficiencyMeter(task) {
  const counts = task.efficiency = {
    rounds: 0, invalid: 0, errors: 0, notApplied: 0, rejectedScans: 0,
    reads: 0, reused: 0, ranges: 0, hostCalls: 0, batchedSpans: 0, reviews: 0,
  }
  return {
    native(op, args) {
      counts.hostCalls++
      if (op === 'subranges') counts.batchedSpans += args.items.length
    },
    observe(kind, name, data) {
      if (kind === 'usage') counts.rounds++
      if (kind === 'call') {
        if (name === 'word_read') counts.reads++
        if (name === 'word_range') counts.ranges++
      }
      if (kind !== 'receipt') return
      const result = data.result?.details
      if (data.error || result?.verified === false) {
        counts.errors++
        counts.invalid++
      } else if (result?.execution_status === 'not_applied') {
        counts.notApplied++
        counts.invalid++
      } else {
        if (name === 'word_scan_math' && result?.skipped > 0) counts.rejectedScans++
        if (name === 'word_read' && result?.reused) counts.reused++
        if (result?.modelReview) counts.reviews++
      }
    },
  }
}
