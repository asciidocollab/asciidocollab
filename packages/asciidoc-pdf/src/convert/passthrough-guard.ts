/**
 * Ruby prelude that leaves out a passthrough where it stands in itself, directly or through others. It shows there as one
 * that Asciidoctor cannot find, as in the preview (`passthrough-restoring.ts` of the web app), whose Asciidoctor is
 * another program. All others come back as Asciidoctor puts them back.
 *
 * Ruby keeps the module in the warm VM, where a second `prepend` of it changes nothing. What it notes is gone once a text
 * is complete.
 */
export const PASSTHROUGH_GUARD = String.raw`
module ::AsciidocollabPassthroughGuard
  # Asciidoctor asks for the passthroughs within one at the same node, before it goes on with the next. A loop is used in
  # place of blocks, as those take the engine much of its small stack where many stand within each other.
  def restore_passthroughs(text)
    around = (@__asciidocollab_around ||= [])
    # Each second part is the number of a passthrough.
    parts = text.split(::Asciidoctor::Substitutors::PassSlotRx, -1)
    index = 1
    while index < parts.size
      number = parts[index]
      if around.include?(number)
        parts[index] = '??pass??'
      else
        around.push(number)
        begin
          parts[index] = super(::Asciidoctor::Substitutors::PASS_START + number + ::Asciidoctor::Substitutors::PASS_END)
        ensure
          around.pop
        end
      end
      index += 2
    end
    parts.join
  end
end
::Asciidoctor::AbstractNode.prepend(::AsciidocollabPassthroughGuard)
`;
