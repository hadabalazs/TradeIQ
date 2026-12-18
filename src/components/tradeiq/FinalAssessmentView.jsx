import React, { useState } from "react";
import { useParams, Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, RotateCcw, Trophy, Sparkles, Lock, Eye } from "lucide-react";
import { getCourse, FINAL_PASS_THRESHOLD, shuffleQuestionOptions, diversifyQuizArray, buildFinalExamPool } from "@/lib/courses";
import { useProgress } from "@/lib/ProgressContext";
import { useAuth } from "@/lib/AuthContext";
import { issueCertificate } from "@/lib/certificates";
import Certificate from "@/components/tradeiq/Certificate";
import FlagQuestion from "@/components/tradeiq/FlagQuestion";
import { FillInBlankQuestion, SortingQuestion } from "@/components/tradeiq/QuestionTypes";
import TermMatchQuestion from "@/components/tradeiq/TermMatchQuestion";
import { completedInCourse } from "@/lib/ProgressContext";
import { currentEdition, editionLabel, hasPassedEdition, hasNewerEditionToTake, recordEditionResult } from "@/lib/editions";

export default function FinalAssessmentView() {
  const { courseId } = useParams();
  const course = getCourse(courseId);
  const { progress, save } = useProgress();
  const { user } = useAuth();
  const [started, setStarted] = useState(false);
  const [current, setCurrent] = useState(0);
  const [selected, setSelected] = useState(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [finished, setFinished] = useState(false);
  const [score, setScore] = useState(0);
  // The final exam used to be multiple-choice only, which made it the least
  // varied assessment in the app. It now runs through the same diversification
  // as module quizzes — but with allowSelfGraded:false, so no flashcards: those
  // are marked by the learner tapping "I Remembered This", which cannot decide a
  // certification. Fill-in-the-blank, sorting and term-match are all checked
  // against a definitive answer, so they are fair game.
  const [shuffledAssessment, setShuffledAssessment] = useState(() =>
    course ? diversifyQuizArray(buildFinalExamPool(course).map(shuffleQuestionOptions), { allowSelfGraded: false }) : []
  );
  const [previewMode, setPreviewMode] = useState(false);
  const [certName, setCertName] = useState(progress?.user_name || "");

  if (!course) {
    return (
      <div className="max-w-2xl mx-auto text-center py-16">
        <p className="text-slate-600 mb-4">Course not found.</p>
        <Link to="/" className="text-tiq-mint hover:underline">Back to courses</Link>
      </div>
    );
  }

  const courseProg = progress?.courses?.[course.id] || {};
  const totalTopics = course.modules.reduce((s, m) => s + m.topics.length, 0);
  // Counted against the course, so a stale topic id cannot unlock certification.
  const allCompleted =
    completedInCourse(course, courseProg.completed_topics).length >= totalTopics || courseProg.unlock_all;
  // The edition sat today. A pass of an earlier edition is kept as it is; this
  // attempt can only add a certificate for the current one.
  const edition = currentEdition(course);
  const passedCurrent = hasPassedEdition(courseProg, edition);
  const newerEdition = hasNewerEditionToTake(course, courseProg);
  const question = shuffledAssessment[current];
  const isLast = current === shuffledAssessment.length - 1;

  const questionType = question?.questionType || "multiple-choice";

  // Exam mode: an answer is recorded without showing whether it was right.
  // Revealing the correct option after every question turned a failed attempt
  // into an answer key for the retake. Typed questions record as soon as they
  // are submitted and the exam moves on, so their own right/wrong view never
  // shows; a multiple-choice pick can be changed until it is confirmed.
  const finish = (finalCorrect) => {
    const pct = Math.round((finalCorrect / shuffledAssessment.length) * 100);
    setCorrectCount(finalCorrect);
    setScore(pct);
    const passed = pct >= FINAL_PASS_THRESHOLD;
    save({
      courses: {
        ...(progress.courses || {}),
        [course.id]: {
          ...courseProg,
          final_assessment_score: Math.max(pct, courseProg.final_assessment_score || 0),
          certified: passed || courseProg.certified || false,
          editions: recordEditionResult(courseProg, edition, pct, passed),
        },
      },
      total_xp: (progress?.total_xp || 0) + finalCorrect * 10 + (passed && !passedCurrent ? 100 : 0),
    });

    // Record the certificate so it can actually be verified. Certificates are
    // only issuable for a signed-in learner — there is no way to attest to a
    // credential for an anonymous device, and printing an id that would fail
    // verification is worse than printing none.
    if (passed && user?.id) {
      issueCertificate({
        userId: user.id,
        courseId: course.id,
        courseTitle: course.certificateTitle || course.title,
        learnerName: progress?.user_name || user.email?.split("@")[0] || "Learner",
        edition,
      }).catch(() => { /* offline or not yet migrated — cert stays unissued */ });
    }

    setFinished(true);
  };

  const record = (isCorrect) => {
    const nextCorrect = correctCount + (isCorrect ? 1 : 0);
    if (isLast) {
      finish(nextCorrect);
      return;
    }
    setCorrectCount(nextCorrect);
    setCurrent((c) => c + 1);
    setSelected(null);
  };

  const confirmChoice = () => {
    if (selected == null) return;
    record(selected === question.answer);
  };

  const retake = () => {
    setShuffledAssessment(diversifyQuizArray(buildFinalExamPool(course).map(shuffleQuestionOptions), { allowSelfGraded: false }));
    setStarted(false);
    setCurrent(0);
    setSelected(null);
    setCorrectCount(0);
    setFinished(false);
    setScore(0);
  };

  // Preview screen
  if (previewMode && !started && !finished) {
    return (
      <div className="py-6">
        <div className="flex items-center justify-between mb-6 max-w-2xl mx-auto">
          <button onClick={() => setPreviewMode(false)} className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-tiq-ink">
            <ArrowLeft className="w-4 h-4" /> Back
          </button>
          <h2 className="font-slab text-lg text-tiq-ink font-bold">Certificate Preview</h2>
          <div className="w-16" />
        </div>
        <Certificate course={course} edition={edition} name={progress?.user_name} score={0} date={new Date()} preview />
        <p className="text-center text-sm text-slate-500 mt-4">This is a preview. Pass the final assessment to earn your certificate.</p>
      </div>
    );
  }

  // Intro screen
  if (!started && !finished) {
    return (
      <div className="max-w-2xl mx-auto text-center py-10">
        <div className="w-16 h-16 rounded-full bg-tiq-mint/10 border border-tiq-mint/30 flex items-center justify-center mx-auto mb-4">
          <Trophy className="w-8 h-8 text-tiq-mint" />
        </div>
        <h1 className="font-slab text-3xl text-tiq-ink font-bold mb-2">Final Assessment</h1>
        <p className="text-slate-600 mb-6">
          {shuffledAssessment.length} questions covering all modules. Score {FINAL_PASS_THRESHOLD}% or higher to earn your TradeIQ Certificate.
        </p>
        <p className="text-sm text-slate-500 mb-6 -mt-4">
          Answers are not marked as you go. You get your score at the end, and each attempt draws a fresh set of questions.
        </p>

        {!allCompleted ? (
          <div className="inline-flex items-center gap-2 px-4 py-3 rounded-lg bg-white border border-tiq-border text-slate-500 mb-4">
            <Lock className="w-4 h-4" />
            <span className="text-sm">Complete all module topics first</span>
          </div>
        ) : (
          <div>
            {passedCurrent && (
              <p className="text-sm text-emerald-600 mb-4">You're already certified! Retake to improve your score.</p>
            )}
            {newerEdition && (
              <p className="text-sm text-slate-600 mb-4 max-w-lg mx-auto">
                This course has been updated to the {editionLabel(edition)}. Your certificate for the earlier
                edition stays valid. Pass this assessment to earn a {editionLabel(edition)} certificate as well.
              </p>
            )}
            <div className="flex items-center justify-center gap-3">
              <button
                onClick={() => setStarted(true)}
                disabled={!allCompleted}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-tiq-mint text-white font-semibold hover:bg-tiq-mint/90 transition disabled:opacity-40"
              >
                Begin Final Assessment
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                onClick={() => setPreviewMode(true)}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-tiq-border text-slate-600 hover:bg-tiq-mintLight transition font-medium"
              >
                <Eye className="w-4 h-4" />
                Preview Certificate
              </button>
            </div>
          </div>
        )}

        <div className="mt-6">
          <Link to={`/course/${course.id}`} className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-tiq-ink">
            <ArrowLeft className="w-4 h-4" /> Back to dashboard
          </Link>
        </div>
      </div>
    );
  }

  // Results screen
  if (finished) {
    const passed = score >= FINAL_PASS_THRESHOLD;
    return (
      <div className="py-6">
        {passed ? (
          <>
            <div className="text-center mb-8">
              <div className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 mb-2">
                <Sparkles className="w-4 h-4" />
                <span className="font-semibold">Certification Earned!</span>
              </div>
              <p className="text-slate-600">You scored {correctCount} of {shuffledAssessment.length} ({score}%)</p>
            </div>
            <div className="max-w-2xl mx-auto mb-6">
              <label className="block text-xs font-medium text-slate-500 mb-1.5">Name on certificate</label>
              <div className="flex gap-2">
                <input
                  value={certName}
                  onChange={(e) => setCertName(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-lg bg-tiq-mintLight border border-tiq-border text-tiq-ink focus:outline-none focus:border-tiq-mint/50"
                  placeholder="Your name"
                />
                <button
                  onClick={() => certName.trim() && save({ user_name: certName.trim() })}
                  disabled={!certName.trim() || certName.trim() === progress?.user_name}
                  className="px-4 py-2 rounded-lg bg-tiq-mint text-white text-sm font-medium hover:bg-tiq-mint/90 transition disabled:opacity-40"
                >
                  Update
                </button>
              </div>
            </div>
            <Certificate course={course} edition={edition} name={certName || progress?.user_name} score={Math.max(score, courseProg.editions?.[edition]?.score || 0)} date={new Date()} />
          </>
        ) : (
          <div className="max-w-2xl mx-auto text-center py-8">
            <div className="w-20 h-20 rounded-full bg-tiq-mintLight mx-auto mb-4 flex items-center justify-center">
              <RotateCcw className="w-10 h-10 text-slate-500" />
            </div>
            <h2 className="font-slab text-2xl text-tiq-ink font-bold mb-2">Almost There</h2>
            <p className="text-slate-600 mb-1">You scored <span className="text-tiq-mint font-mono-tiq font-bold text-lg">{score}%</span></p>
            <p className="text-sm text-slate-500 mb-6">You need {FINAL_PASS_THRESHOLD}% to certify. Review the modules and try again.</p>
            <div className="flex items-center justify-center gap-3">
              <button onClick={retake} className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-tiq-mint text-white font-semibold hover:bg-tiq-mint/90 transition text-sm">
                <RotateCcw className="w-4 h-4" /> Try Again
              </button>
              <Link to={`/course/${course.id}`} className="flex items-center gap-1.5 px-4 py-2 rounded-lg border border-tiq-border text-slate-600 hover:bg-tiq-mintLight transition text-sm">
                <ArrowLeft className="w-4 h-4" /> Dashboard
              </Link>
            </div>
          </div>
        )}
        {passed && (
          <div className="text-center mt-8">
            <button onClick={retake} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-tiq-border text-slate-600 hover:bg-tiq-mintLight transition text-sm">
              <RotateCcw className="w-4 h-4" /> Retake
            </button>
          </div>
        )}
      </div>
    );
  }

  // Quiz screen
  return (
    <div className="max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-4">
        <span className="text-xs font-mono-tiq text-slate-500">
          Question {current + 1} of {shuffledAssessment.length}
        </span>
        <div className="flex-1 h-1 bg-tiq-mintLight rounded-full mx-3 overflow-hidden">
          <div className="h-full bg-tiq-mint transition-all" style={{ width: `${(current / shuffledAssessment.length) * 100}%` }} />
        </div>
        <FlagQuestion
          question={question}
          courseId={course?.id}
          topicId={question._topicId}
          className="shrink-0"
        />
      </div>

      {questionType !== "multiple-choice" ? (
        <div className="mb-5">
          {questionType === "fill-in-the-blank" && (
            <FillInBlankQuestion key={`fb-${current}`} question={question} answered={false} onAnswered={record} showExplanation={false} />
          )}
          {questionType === "sorting" && (
            <SortingQuestion key={`so-${current}`} question={question} answered={false} onAnswered={record} showExplanation={false} />
          )}
          {questionType === "term-match" && (
            <TermMatchQuestion key={`tm-${current}`} question={question} answered={false} onAnswered={record} showExplanation={false} />
          )}
        </div>
      ) : (
      <>
      <h2 className="font-slab text-xl text-tiq-ink font-bold mb-5">{question.q}</h2>

      <div className="space-y-2.5 mb-5">
        {question.options.map((opt, idx) => {
          const isSelected = idx === selected;
          const style = isSelected
            ? "border-tiq-mint bg-tiq-mint/10 text-tiq-ink"
            : "border-tiq-border bg-white hover:border-tiq-mint/30 text-slate-700";
          return (
            <button
              key={idx}
              onClick={() => setSelected(idx)}
              aria-pressed={isSelected}
              className={`w-full text-left px-4 py-3 rounded-lg border transition flex items-center gap-3 ${style}`}
            >
              <span className="w-6 h-6 rounded-full border border-current flex items-center justify-center text-xs font-mono-tiq shrink-0">
                {String.fromCharCode(65 + idx)}
              </span>
              <span className="text-sm flex-1">{opt}</span>
            </button>
          );
        })}
      </div>

      <button
        onClick={confirmChoice}
        disabled={selected == null}
        className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-tiq-mint text-white font-semibold hover:bg-tiq-mint/90 transition ml-auto disabled:opacity-40"
      >
        {isLast ? "Submit Exam" : "Next Question"}
        <ArrowRight className="w-4 h-4" />
      </button>
      </>
      )}

    </div>
  );
}