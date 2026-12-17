export function LineCounts({ added, removed }: { added: number; removed: number }) {
  return (
    <span class="line-counts">
      {added > 0 && <span class="added">+{added.toLocaleString()}</span>}
      {removed > 0 && <span class="removed">−{removed.toLocaleString()}</span>}
    </span>
  )
}
