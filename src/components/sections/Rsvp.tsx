import { useState, type FormEvent } from 'react';
import { CalendarClock, Check, Heart, Search, X } from 'lucide-react';
import { RSVP_CLOSES_AT, RSVP_DEADLINE, RSVP_DEADLINE_LABEL } from '../../data/wedding';
import { rsvpLookup, rsvpRespond, type RsvpPerson, type RsvpReason } from '../../lib/api';
import { cn } from '../../lib/cn';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { SectionHeading } from '../ui/SectionHeading';

const DAY = 24 * 60 * 60 * 1000;

type Choice = 'confirmed' | 'declined';

const MESSAGES: Partial<Record<RsvpReason, string>> = {
  short: 'Digite seu nome e sobrenome.',
  not_found: 'Não encontramos esse nome na lista. Confira a grafia ou fale com os noivos.',
  ambiguous: 'Há mais de um convidado com esse nome. Digite o nome completo, como está no convite.',
  throttled: 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.',
  closed: 'O prazo de confirmação já encerrou. Fale direto com os noivos.',
  invalid: 'Algo não bateu na sua resposta. Busque seu nome de novo.',
};

const formatDay = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

/** Mostra a resposta atual de cada pessoa e quem a deu, para ninguém responder duas vezes sem saber. */
function currentAnswer(person: RsvpPerson) {
  if (person.status === 'pending') return 'Ainda sem resposta';
  const label = person.status === 'confirmed' ? 'Confirmado' : 'Não vai';
  const by = person.is_self || !person.responded_by ? '' : ` por ${person.responded_by.split(' ')[0]}`;
  const when = person.responded_at ? ` em ${formatDay(person.responded_at)}` : '';
  return `${label}${by}${when}`;
}

/**
 * Quem buscou vem primeiro. Se for o titular, os demais são os acompanhantes dele;
 * se for acompanhante, os demais são os titulares a quem está ligado.
 */
function describeInvite(group: RsvpPerson[]) {
  const self = group.find((person) => person.is_self);
  if (!self) return null;
  const others = group.filter((person) => !person.is_self);
  const selfIsHost = self.kind !== 'companion';
  const hosts = selfIsHost ? [self] : others;
  return {
    self,
    others,
    selfIsHost,
    title: `Convite de ${hosts.map((host) => host.full_name).join(' e ')}`,
    badge: selfIsHost ? 'Titular do convite' : 'Você',
    othersLabel: selfIsHost
      ? 'Acompanhantes do convite:'
      : others.length > 1
        ? 'Titulares do convite:'
        : 'Titular do convite:',
  };
}

function PersonRow({
  person,
  badge,
  nested,
  choice,
  onChoose,
}: {
  person: RsvpPerson;
  badge?: string;
  nested?: boolean;
  choice?: Choice;
  onChoose: (id: string, choice: Choice) => void;
}) {
  return (
    <li
      className={cn(
        'flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between',
        nested ? 'pl-4 sm:pl-6' : 'px-4 sm:px-5',
      )}
    >
      <div>
        <p
          className={cn('flex flex-wrap items-center gap-2 text-ink', badge ? 'text-lg font-semibold' : 'font-medium')}
        >
          {person.full_name}
          {badge && (
            <span className="inline-flex items-center rounded-full bg-clay/15 px-2.5 py-0.5 text-[0.6875rem] font-medium tracking-wide text-clay-dark">
              {badge}
            </span>
          )}
        </p>
        <p className="mt-0.5 font-mono text-xs text-muted">{currentAnswer(person)}</p>
      </div>

      <div className="flex gap-2" role="group" aria-label={`Resposta de ${person.full_name}`}>
        {(['confirmed', 'declined'] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={choice === option}
            onClick={() => onChoose(person.id, option)}
            className={cn(
              'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold tracking-wider uppercase transition-colors duration-150',
              choice === option ? 'border-clay bg-clay text-paper' : 'border-clay/30 text-clay hover:border-clay',
            )}
          >
            {option === 'confirmed' ? <Check className="size-3.5" /> : <X className="size-3.5" />}
            {option === 'confirmed' ? 'Vou' : 'Não vou'}
          </button>
        ))}
      </div>
    </li>
  );
}

export function Rsvp() {
  const remaining = Math.ceil((RSVP_DEADLINE.getTime() - Date.now()) / DAY);
  // Passado o prazo divulgado, o formulário segue aberto até o prazo real; só a copy muda.
  const overdue = remaining <= 0;
  const expired = Date.now() > RSVP_CLOSES_AT.getTime();

  const [name, setName] = useState('');
  const [group, setGroup] = useState<RsvpPerson[] | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);

  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    setBusy(true);
    setMessage('');
    setSaved(false);
    try {
      const result = await rsvpLookup(name);
      if (result.reason === 'ok' && result.group) {
        setGroup(result.group);
        // Começa pelas respostas já dadas: quem abre de novo vê o que está valendo.
        setChoices(
          Object.fromEntries(result.group.filter((p) => p.status !== 'pending').map((p) => [p.id, p.status as Choice])),
        );
      } else {
        setGroup(null);
        setMessage(MESSAGES[result.reason] ?? 'Não foi possível buscar agora.');
      }
    } catch {
      setMessage('Não foi possível buscar agora. Tente de novo.');
    } finally {
      setBusy(false);
    }
  };

  const choose = (id: string, choice: Choice) => setChoices((prev) => ({ ...prev, [id]: choice }));
  const invite = group && describeInvite(group);
  // Só vai o que mudou: reenviar resposta antiga trocaria "confirmado por" de quem já tinha respondido.
  const changed = group ? group.filter((person) => choices[person.id] && choices[person.id] !== person.status) : [];
  const unanswered = group ? group.filter((person) => !choices[person.id]).length : 0;

  const submit = async () => {
    if (!group) return;
    const answers = changed.map((person) => ({ id: person.id, status: choices[person.id] }));
    setBusy(true);
    setMessage('');
    try {
      const result = await rsvpRespond(name, answers);
      if (result.reason === 'ok') {
        setSaved(true);
        const refreshed = await rsvpLookup(name);
        if (refreshed.group) setGroup(refreshed.group);
      } else {
        setMessage(MESSAGES[result.reason] ?? 'Não foi possível salvar agora.');
      }
    } catch {
      setMessage('Não foi possível salvar agora. Tente de novo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id="rsvp" className="px-6 py-24 md:px-10 md:py-32">
      <div className="mx-auto max-w-3xl rounded-3xl border border-clay/15 bg-paper p-8 shadow-card md:p-16">
        <div className="text-center">
          <Heart className="mx-auto size-8 fill-current text-clay" />
          <SectionHeading
            className="mt-6"
            eyebrow="Sua presença"
            title="Confirmação de presença"
            description={
              expired ? (
                <>
                  O prazo de confirmação encerrou em{' '}
                  <strong className="font-semibold text-ink">{RSVP_DEADLINE_LABEL}</strong>. Se ainda não respondeu,
                  fale direto com os noivos.
                </>
              ) : overdue ? (
                <>
                  O prazo foi <strong className="font-semibold text-ink">{RSVP_DEADLINE_LABEL}</strong>. Se ainda não
                  respondeu, busque seu nome e confirme agora: estamos fechando os números com o buffet.
                </>
              ) : (
                <>
                  Busque seu nome para responder por você e por quem está no seu convite. O prazo é{' '}
                  <strong className="font-semibold text-ink">{RSVP_DEADLINE_LABEL}</strong>.
                </>
              )
            }
          />
          <p className="mt-6 inline-flex items-center gap-2 rounded-full border border-clay/30 px-5 py-2 font-mono text-xs tracking-[0.2em] text-clay uppercase">
            <CalendarClock className="size-3.5" />
            {expired
              ? 'Prazo encerrado'
              : overdue
                ? 'Últimos dias para confirmar'
                : remaining === 1
                  ? 'Último dia para confirmar'
                  : `Faltam ${remaining} dias para confirmar`}
          </p>
        </div>

        {!expired && (
          <form onSubmit={search} className="mx-auto mt-10 flex max-w-md flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Input
                label="Seu nome e sobrenome"
                name="rsvp_name"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Elaine Utiyke"
              />
            </div>
            <Button type="submit" size="lg" disabled={busy || !name.trim()} className="shrink-0">
              <Search className="size-4" /> Buscar
            </Button>
          </form>
        )}

        {message && <p className="mx-auto mt-6 max-w-md text-center text-sm text-clay-dark">{message}</p>}

        {group && invite && !expired && (
          <div className="mx-auto mt-10 max-w-xl">
            <div className="overflow-hidden rounded-2xl border border-clay/15 bg-white">
              <div className="border-b border-clay/10 bg-clay/5 px-4 py-5 sm:px-5">
                <h3 className="font-serif text-2xl font-semibold text-clay-darker sm:text-3xl">{invite.title}</h3>
                <p className="mt-1 text-xs tracking-wider text-muted uppercase">
                  Selecione a presença para cada pessoa abaixo:
                </p>
              </div>

              <ul>
                <PersonRow
                  person={invite.self}
                  badge={invite.badge}
                  choice={choices[invite.self.id]}
                  onChoose={choose}
                />
              </ul>

              {invite.others.length > 0 && (
                <div className="mx-4 mt-2 border-t border-dashed border-clay/20 pt-4 sm:mx-5">
                  <p className="text-[0.6875rem] font-bold tracking-widest text-clay-dark uppercase">
                    {invite.othersLabel}
                  </p>
                  <ul className="divide-y divide-clay/10">
                    {invite.others.map((person) => (
                      <PersonRow
                        key={person.id}
                        person={person}
                        nested={invite.selfIsHost}
                        choice={choices[person.id]}
                        onChoose={choose}
                      />
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <Button size="lg" onClick={submit} disabled={busy || changed.length === 0} className="mt-6 w-full">
              {busy ? 'Salvando' : 'Enviar resposta'}
            </Button>
            {changed.length > 0 && unanswered > 0 && (
              <p className="mt-3 text-center font-mono text-xs text-muted">
                Quem ficar sem escolha continua pendente e pode responder depois.
              </p>
            )}

            {saved && (
              <p className="mt-4 flex items-center justify-center gap-2 text-sm text-ink">
                <Check className="size-4 text-clay" /> Resposta registrada. Você pode voltar e mudar até o prazo.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
